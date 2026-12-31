import type { ServerWebSocket } from "bun";
import { tableFromArrays, tableToIPC } from "apache-arrow";
import { assertAccess, authorize } from "../lib/access";
import { currentUser, userContext } from "../lib/current-user";
import { previewRows } from "../lib/dataset-rows";
import {
	aggregateState,
	evaluateDescription,
	runState,
} from "../lib/contour-engine";
import { failedPrecondition, invalidArgument } from "../lib/conjure";
import { settingsOf } from "../lib/code-repo";
import { answerText } from "../lib/llm-completion";
import { catalog, findModel } from "../lib/llm-providers";
import { persistentMap } from "../lib/persistent-state";
import { filesOf as repositoryFilesOf } from "../lib/code-repo";
import { filesOf, resources, schemaOf, type Field } from "../lib/store";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { json, type Service } from "../router";

type EndpointConfig = {
	activationEvents: unknown[];
	documentSelector: unknown[];
};

type Workspace = {
	workspaceRid: string;
	workspaceSecret: string;
	repositoryRid: string | null;
	ownerId?: string;
	expiresInSeconds: number;
	endpoints: Record<string, EndpointConfig>;
};

type MessageQueue = {
	serverToClient: unknown[];
	clientToServer: unknown[];
	createdAt: number;
	lastSeen: number;
};

type DocumentState = {
	uri: string;
	text: string;
	languageId?: string;
	version?: number;
};

type Location = {
	uri: string;
	range: {
		start: { line: number; character: number };
		end: { line: number; character: number };
	};
};

type SymbolMatch = Location & {
	name: string;
	kind: number;
	detail?: string;
};

const prefix = "/code-assist-proxy/api";
const expiresInSeconds = 3600;
const { map: workspaces, save: saveWorkspaces } = await persistentMap<
	string,
	Workspace
>("code-assist-proxy", "workspaces");
const { map: queues, save: saveQueues } = await persistentMap<
	string,
	MessageQueue
>("code-assist-proxy", "queues");
type StoredDocuments = Array<[string, DocumentState]>;
const persistedDocuments = await persistentMap<string, StoredDocuments>(
	"code-assist-proxy",
	"documents",
);
const documents = new Map<string, Map<string, DocumentState>>(
	[...persistedDocuments.map].map(([workspaceRid, docs]) => [
		workspaceRid,
		new Map(docs),
	]),
);
const saveDocuments = () => {
	persistedDocuments.map.clear();
	for (const [workspaceRid, docs] of documents)
		persistedDocuments.map.set(workspaceRid, [...docs.entries()]);
	persistedDocuments.save();
};

const endpoints = {
	python: {
		activationEvents: [
			{ type: "onLanguage", onLanguage: { language: "python" } },
		],
		documentSelector: [{ language: "python" }],
	},
	sql: {
		activationEvents: [{ type: "onLanguage", onLanguage: { language: "sql" } }],
		documentSelector: [{ language: "sql" }],
	},
} satisfies Record<string, EndpointConfig>;

const notFound = (workspaceRid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { workspaceRid },
		},
		{ status: 404 },
	);

const datasetNotFound = (datasetRid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { datasetRid },
		},
		{ status: 404 },
	);

const notImplemented = () => failedPrecondition("Default:FailedPrecondition");

const ownsWorkspace = (workspace: Workspace | undefined) =>
	workspace !== undefined && workspace.ownerId === currentUser().id;

const ownedWorkspace = (workspaceRid: string) => {
	const workspace = workspaces.get(workspaceRid);
	return ownsWorkspace(workspace) ? workspace : undefined;
};

const reusable = (repositoryRid: string | null) =>
	repositoryRid === null
		? undefined
		: [...workspaces.values()].find(
				(workspace) =>
					workspace.repositoryRid === repositoryRid && ownsWorkspace(workspace),
			);

const create = (repositoryRid: string | null): Workspace => {
	const workspace: Workspace = {
		workspaceRid: `ri.code-assist.main.workspace.${crypto.randomUUID()}`,
		workspaceSecret: crypto.randomUUID().replaceAll("-", ""),
		repositoryRid,
		ownerId: currentUser().id,
		expiresInSeconds,
		endpoints,
	};
	workspaces.set(workspace.workspaceRid, workspace);
	saveWorkspaces();
	return workspace;
};

const fieldView = (field: Field) => ({
	...field,
	customMetadata: {},
	metadata: { rawValue: field.type },
	userDefinedTypeClass: null,
});

const datasetMetadata = (datasetRid: string) => {
	const schema = schemaOf(datasetRid);
	if (!schema) return undefined;
	return {
		__typename: "CodeAssistWorkspaceDatasetMetadata",
		rowsInfo: { schema: schema.fields.map(fieldView) },
	};
};

const datasetRidFrom = (value: unknown) => {
	if (!value || typeof value !== "object" || Array.isArray(value))
		return undefined;
	const body = value as Record<string, unknown>;
	const direct = body.arrowDatasetId ?? body.datasetId ?? body.rid;
	if (typeof direct === "string") return direct;
	const dataset = body.dataset;
	if (dataset && typeof dataset === "object" && !Array.isArray(dataset)) {
		const id = (dataset as Record<string, unknown>).id;
		if (typeof id === "string") return id;
	}
	return undefined;
};

const readableDatasetRid = async (value: unknown) => {
	const rid = datasetRidFrom(value);
	if (rid) await assertAccess(rid);
	return rid;
};

const previewLimit = (workspace: Workspace, key: string, ceiling: number) => {
	const n = workspace.repositoryRid && settingsOf(workspace.repositoryRid)[key];
	return typeof n === "number" && Number.isSafeInteger(n) && n > 0
		? Math.min(n, ceiling)
		: ceiling;
};
const datasetJson = async (datasetRid: string, maxRows: number) => {
	const schema = schemaOf(datasetRid);
	if (!schema) return undefined;
	const preview = await previewRows(datasetRid, maxRows + 1);
	return {
		columns: preview.columns,
		rows: preview.rows.slice(0, maxRows),
		foundryFields: schema.fields.map(fieldView),
		foundrySchema: {
			foundryFieldSchemas: schema.fields.map((field) =>
				JSON.stringify(fieldView(field)),
			),
		},
		isTruncated: preview.rows.length > maxRows,
	};
};

const coerceArrowValue = (value: unknown, type: string) => {
	if (value === "" || value === null || value === undefined) return null;
	if (type === "BOOLEAN") {
		if (typeof value === "boolean") return value;
		return String(value).toLowerCase() === "true";
	}
	if (
		["INTEGER", "LONG", "SHORT", "BYTE", "FLOAT", "DOUBLE", "DECIMAL"].includes(
			type,
		)
	)
		return Number(value);
	return String(value);
};

const datasetArrow = async (datasetRid: string, maxRows: number) => {
	const schema = schemaOf(datasetRid);
	if (!schema) return undefined;
	const result = await execute(limit(scan(datasetRid), maxRows));
	const arrays = Object.fromEntries(
		schema.fields.map((field) => {
			const index = result.columns.findIndex(
				(column) => column.name === field.name,
			);
			const values = result.rows.map((row) =>
				coerceArrowValue(
					index < 0 ? null : row[index],
					field.type.toUpperCase(),
				),
			);
			return [field.name, values];
		}),
	);
	return tableToIPC(tableFromArrays(arrays), "stream");
};

const queueKey = (
	workspaceRid: string,
	endpointId: string,
	instanceId: string,
) => `${workspaceRid}\n${endpointId}\n${instanceId}`;

const queueOf = (
	workspaceRid: string,
	endpointId: string,
	instanceId: string,
) => {
	const key = queueKey(workspaceRid, endpointId, instanceId);
	const existing = queues.get(key);
	if (existing) {
		existing.lastSeen = Date.now();
		return existing;
	}
	const queue = {
		serverToClient: [],
		clientToServer: [],
		createdAt: Date.now(),
		lastSeen: Date.now(),
	};
	queues.set(key, queue);
	saveQueues();
	return queue;
};

const documentsOf = (workspaceRid: string) => {
	const existing = documents.get(workspaceRid);
	if (existing) return existing;
	const docs = new Map<string, DocumentState>();
	const workspace = workspaces.get(workspaceRid);
	if (workspace?.repositoryRid) {
		for (const [path, text] of repositoryFilesOf(workspace.repositoryRid)) {
			if (path.endsWith("/")) continue;
			docs.set(`file:///${path}`, {
				uri: `file:///${path}`,
				text,
				languageId: languageIdOf(path),
			});
		}
	}
	documents.set(workspaceRid, docs);
	saveDocuments();
	return docs;
};

const languageIdOf = (path: string) => {
	if (/\.py$/i.test(path)) return "python";
	if (/\.sql$/i.test(path)) return "sql";
	if (/\.[cm]?[jt]sx?$/i.test(path)) return "typescript";
	return undefined;
};

const textDocument = (value: unknown) => {
	if (!value || typeof value !== "object" || Array.isArray(value))
		return undefined;
	const text = (value as Record<string, unknown>).textDocument;
	if (!text || typeof text !== "object" || Array.isArray(text))
		return undefined;
	return text as Record<string, unknown>;
};

const positionOf = (value: unknown) => {
	if (!value || typeof value !== "object" || Array.isArray(value))
		return undefined;
	const position = (value as Record<string, unknown>).position;
	if (!position || typeof position !== "object" || Array.isArray(position))
		return undefined;
	return {
		line: Number((position as Record<string, unknown>).line ?? 0),
		character: Number((position as Record<string, unknown>).character ?? 0),
	};
};

const wordPattern = /[A-Za-z_][A-Za-z0-9_]*/g;
const definitionPattern =
	/^\s*(?:def|class|async\s+def|function|const|let|var|interface|type)\s+([A-Za-z_][A-Za-z0-9_]*)|^\s*(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|FUNCTION)\s+)([A-Za-z_][A-Za-z0-9_.$]*)/gim;

const range = (line: number, start: number, end: number) => ({
	start: { line, character: start },
	end: { line, character: end },
});

const wordAt = (text: string, line: number, character: number) => {
	const lines = text.split(/\r?\n/);
	const value = lines[line] ?? "";
	const left =
		value.slice(0, character).match(/[A-Za-z_][A-Za-z0-9_]*$/)?.[0] ?? "";
	const right = value.slice(character).match(/^[A-Za-z0-9_]*/)?.[0] ?? "";
	return `${left}${right}`;
};

const allSymbols = (docs: Map<string, DocumentState>) => {
	const symbols: SymbolMatch[] = [];
	for (const doc of docs.values()) {
		for (const line of doc.text.split(/\r?\n/).entries()) {
			definitionPattern.lastIndex = 0;
			for (const match of line[1].matchAll(definitionPattern)) {
				const name = match[1] ?? match[2];
				if (!name) continue;
				const start = match.index + match[0].lastIndexOf(name);
				symbols.push({
					name,
					kind: /class|interface|type/i.test(match[0])
						? 5
						: /table|view/i.test(match[0])
							? 23
							: 12,
					detail: doc.uri,
					uri: doc.uri,
					range: range(line[0], start, start + name.length),
				});
			}
		}
	}
	return symbols;
};

const currentDoc = (docs: Map<string, DocumentState>, params: unknown) => {
	const uri = textDocument(params)?.uri;
	return typeof uri === "string" ? docs.get(uri) : undefined;
};

const updateDocument = (
	docs: Map<string, DocumentState>,
	method: string,
	params: unknown,
) => {
	const textDoc = textDocument(params);
	const uri = textDoc?.uri;
	if (typeof uri !== "string") return;
	if (method === "textDocument/didClose") {
		docs.delete(uri);
		saveDocuments();
		return;
	}
	if (method === "textDocument/didOpen") {
		docs.set(uri, {
			uri,
			text: String(textDoc.text ?? ""),
			languageId:
				typeof textDoc.languageId === "string"
					? textDoc.languageId
					: languageIdOf(uri),
			version:
				typeof textDoc.version === "number" ? textDoc.version : undefined,
		});
		saveDocuments();
		return;
	}
	if (method !== "textDocument/didChange") return;
	const existing = docs.get(uri) ?? {
		uri,
		text: "",
		languageId: languageIdOf(uri),
	};
	const changes =
		params && typeof params === "object" && !Array.isArray(params)
			? (params as Record<string, unknown>).contentChanges
			: undefined;
	if (Array.isArray(changes)) {
		const last = changes.at(-1);
		if (last && typeof last === "object" && !Array.isArray(last))
			existing.text = String((last as Record<string, unknown>).text ?? "");
	}
	docs.set(uri, existing);
	saveDocuments();
};

const completions = (docs: Map<string, DocumentState>) => {
	const names = new Set<string>();
	for (const doc of docs.values()) {
		for (const match of doc.text.matchAll(wordPattern))
			if (match[0].length > 1) names.add(match[0]);
	}
	for (const resource of resources) names.add(resource.name);
	return [...names]
		.sort()
		.slice(0, 200)
		.map((label) => ({ label, kind: 6 }));
};

const diagnostics = (doc: DocumentState) => {
	const results = [];
	const stack: { char: string; line: number; character: number }[] = [];
	const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
	for (const [line, value] of doc.text.split(/\r?\n/).entries()) {
		if (/\t/.test(value))
			results.push({
				range: range(line, value.indexOf("\t"), value.indexOf("\t") + 1),
				severity: 3,
				source: "fossantir-code-assist",
				message: "tab indentation",
			});
		for (const [character, char] of [...value].entries()) {
			if (pairs[char]) stack.push({ char, line, character });
			else if (Object.values(pairs).includes(char)) {
				const last = stack.at(-1);
				if (last && pairs[last.char] === char) stack.pop();
				else
					results.push({
						range: range(line, character, character + 1),
						severity: 2,
						source: "fossantir-code-assist",
						message: `unmatched ${char}`,
					});
			}
		}
	}
	for (const item of stack.slice(-20))
		results.push({
			range: range(item.line, item.character, item.character + 1),
			severity: 2,
			source: "fossantir-code-assist",
			message: `unmatched ${item.char}`,
		});
	return results;
};

const codeActions = (doc: DocumentState) => {
	const actions = [];
	if (doc.text.includes("\t")) {
		const lines = doc.text.split(/\r?\n/);
		actions.push({
			title: "Replace tabs with spaces",
			kind: "quickfix",
			edit: {
				changes: {
					[doc.uri]: [
						{
							range: range(lines.length - 1, 0, lines.at(-1)?.length ?? 0),
							newText: doc.text.replaceAll("\t", "    "),
						},
					],
				},
			},
		});
	}
	return actions;
};

const aipCompletion = async (repositoryRid: string | null | undefined, params: unknown) => {
	if (!repositoryRid || !(await authorize(repositoryRid)).allowed) return undefined;
	const settings = settingsOf(repositoryRid) as { isEnabledByDefault?: boolean; aipCompletionModel?: string };
	if (settings.isEnabledByDefault !== true) return undefined;
	const model = settings.aipCompletionModel ? findModel(settings.aipCompletionModel) : catalog().find((item) => item.provider.type !== "echo");
	if (!model || model.provider.type === "echo") return undefined;
	const raw = (params as { userCode?: { raw?: { code?: string; cursor?: number; language?: string } } } | undefined)?.userCode?.raw;
	const code = String(raw?.code ?? "");
	const cursor = Math.max(0, Math.min(Number(raw?.cursor ?? code.length), code.length));
	const text = await answerText(model, `Complete the ${raw?.language ?? "source"} code at <cursor>. Return only the inserted code, with no markdown.\n\n${code.slice(0, cursor)}<cursor>${code.slice(cursor)}`);
	const completion = text.replace(/^```[\w-]*\n?|\n?```$/g, "");
	return completion ? [completion] : [];
};

const responseFor = (workspaceRid: string, message: unknown) => {
	if (!message || typeof message !== "object" || Array.isArray(message))
		return undefined;
	const request = message as Record<string, unknown>;
	const method = typeof request.method === "string" ? request.method : "";
	const docs = documentsOf(workspaceRid);
	if (method.startsWith("textDocument/did"))
		updateDocument(docs, method, request.params);
	if (
		method === "textDocument/didOpen" ||
		method === "textDocument/didChange"
	) {
		const doc = currentDoc(docs, request.params);
		return doc
			? {
					jsonrpc: "2.0",
					method: "textDocument/publishDiagnostics",
					params: { uri: doc.uri, diagnostics: diagnostics(doc) },
				}
			: undefined;
	}
	if (request.id === undefined) return undefined;
	if (method === "initialize")
		return {
			jsonrpc: "2.0",
			id: request.id,
			result: {
				capabilities: {
					textDocumentSync: 1,
					completionProvider: { triggerCharacters: ["."] },
					definitionProvider: true,
					hoverProvider: true,
					documentSymbolProvider: true,
					workspaceSymbolProvider: true,
					codeActionProvider: true,
					referencesProvider: true,
					renameProvider: false,
					experimental: {},
				},
				serverInfo: { name: "fossantir-code-assist", version: "0" },
			},
		};
	if (method === "shutdown")
		return { jsonrpc: "2.0", id: request.id, result: null };
	if (method === "textDocument/completion")
		return {
			jsonrpc: "2.0",
			id: request.id,
			result: { isIncomplete: false, items: completions(docs) },
		};
	if (method === "textDocument/documentSymbol") {
		const doc = currentDoc(docs, request.params);
		return {
			jsonrpc: "2.0",
			id: request.id,
			result: doc
				? allSymbols(new Map([[doc.uri, doc]])).map((symbol) => ({
						name: symbol.name,
						kind: symbol.kind,
						range: symbol.range,
						selectionRange: symbol.range,
					}))
				: [],
		};
	}
	if (method === "workspace/symbol") {
		const query =
			request.params && typeof request.params === "object"
				? String((request.params as Record<string, unknown>).query ?? "")
				: "";
		return {
			jsonrpc: "2.0",
			id: request.id,
			result: allSymbols(docs)
				.filter((symbol) =>
					symbol.name.toLowerCase().includes(query.toLowerCase()),
				)
				.map((symbol) => ({
					name: symbol.name,
					kind: symbol.kind,
					location: { uri: symbol.uri, range: symbol.range },
				})),
		};
	}
	if (
		method === "textDocument/definition" ||
		method === "textDocument/references"
	) {
		const doc = currentDoc(docs, request.params);
		const position = positionOf(request.params);
		const word =
			doc && position
				? wordAt(doc.text, position.line, position.character)
				: "";
		const locations = allSymbols(docs)
			.filter((symbol) => symbol.name === word)
			.map((symbol) => ({ uri: symbol.uri, range: symbol.range }));
		return {
			jsonrpc: "2.0",
			id: request.id,
			result:
				method === "textDocument/definition"
					? (locations[0] ?? null)
					: locations,
		};
	}
	if (method === "textDocument/codeAction") {
		const doc = currentDoc(docs, request.params);
		return {
			jsonrpc: "2.0",
			id: request.id,
			result: doc ? codeActions(doc) : [],
		};
	}
	if (method === "textDocument/hover") {
		const doc = currentDoc(docs, request.params);
		const position = positionOf(request.params);
		const word =
			doc && position
				? wordAt(doc.text, position.line, position.character)
				: "";
		return {
			jsonrpc: "2.0",
			id: request.id,
			result: word
				? { contents: { kind: "markdown", value: `\`${word}\`` } }
				: null,
		};
	}
	return { jsonrpc: "2.0", id: request.id, result: null };
};

const completionResponse = async (workspaceRid: string, request: Record<string, unknown>) => {
	const envelope = { jsonrpc: "2.0", id: request.id };
	try {
		const completions = await aipCompletion(workspaces.get(workspaceRid)?.repositoryRid, request.params);
		return { ...envelope, result: { completions: completions ?? completionFor((request.params ?? {}) as Parameters<typeof completionFor>[0]) } };
	} catch {
		return { ...envelope, error: { code: -32603, message: "Code completion failed" } };
	}
};

const handleClientMessage = (
	workspaceRid: string,
	queue: MessageQueue,
	message: unknown,
): void | Promise<void> => {
	queue.clientToServer.push(message);
	const request = message as Record<string, unknown> | null;
	if (request?.method === "codeCompletion/completeV2" && request.id !== undefined)
		return completionResponse(workspaceRid, request).then((response) => {
			queue.serverToClient.push(response);
			saveQueues();
		});
	const response = responseFor(workspaceRid, message);
	if (response) queue.serverToClient.push(response);
	saveQueues();
};

const workspaceFromRest = (rest: string) => {
	const match = /^\/workspaces\/([^/]+)(?:\/(.*))?$/.exec(rest);
	if (!match) return undefined;
	const workspaceRid = decodeURIComponent(match[1]);
	const workspace = ownedWorkspace(workspaceRid);
	return { workspaceRid, workspace, tail: match[2] ?? "" };
};

const requireWorkspace = (rest: string) => {
	const entry = workspaceFromRest(rest);
	if (!entry) return undefined;
	if (!entry.workspace) return notFound(entry.workspaceRid);
	return entry as { workspaceRid: string; workspace: Workspace; tail: string };
};

export const codeAssistWorkspaceGraphql = (workspaceRid: string) => {
	const workspace = ownedWorkspace(workspaceRid);
	if (!workspace) return null;
	return {
		__typename: "CodeAssistWorkspace",
		rid: workspace.workspaceRid,
		workspaceRid: workspace.workspaceRid,
		workspaceSecret: workspace.workspaceSecret,
		_id: Buffer.from(`fossantir:CodeAssistWorkspace:${workspaceRid}`).toString(
			"base64",
		),
	};
};

export const codeAssistDatasetMetadata = datasetMetadata;

export const codeAssistSocketData = (url: URL) => {
	const user = currentUser();
	const match =
		/^\/code-assist-proxy\/ws\/api\/workspaces\/([^/]+)\/endpoints\/([^/]+)$/.exec(
			decodeURIComponent(url.pathname),
		);
	const workspaceRid = match ? decodeURIComponent(match[1]) : "";
	const endpointId = match ? decodeURIComponent(match[2]) : "";
	const endpointInstanceId = url.searchParams.get("endpointInstanceId") ?? "";
	return {
		open(ws: ServerWebSocket<unknown>) {
			const workspace = workspaces.get(workspaceRid);
			if (workspace?.ownerId !== user.id)
				return ws.close(4002, "workspace endpoint not found");
			if (!workspace || !workspace.endpoints[endpointId] || !endpointInstanceId)
				return ws.close(4002, "workspace endpoint not found");
			queueOf(workspaceRid, endpointId, endpointInstanceId);
		},
		message(ws: ServerWebSocket<unknown>, raw: string | Buffer) {
			if (workspaces.get(workspaceRid)?.ownerId !== user.id)
				return ws.close(4002, "workspace endpoint not found");
			const queue = queueOf(workspaceRid, endpointId, endpointInstanceId);
			let parsed: unknown;
			try {
				parsed = JSON.parse(String(raw));
			} catch {
				return ws.close(4000, "invalid json");
			}
			const flush = () => {
				for (const message of queue.serverToClient.splice(0))
					ws.send(JSON.stringify(message));
			};
			const pending = userContext.run(user, () => handleClientMessage(workspaceRid, queue, parsed));
			if (pending) return void pending.then(flush);
			flush();
		},
	};
};

const completionFor = (request: {
	userCode?: { type?: string; raw?: { code?: string; cursor?: number | { offset?: number } } };
	code?: string;
	cursor?: number | { offset?: number };
	codeBeforeCursor?: string;
}) => {
	const raw = request.userCode?.raw ?? request;
	const code =
		typeof raw.code === "string"
			? raw.code
			: String(request.codeBeforeCursor ?? "");
	const position = "cursor" in raw ? raw.cursor : undefined;
	const cursor =
		typeof position === "number"
			? position
			: typeof position === "object" && typeof position?.offset === "number"
				? position.offset
				: code.length;
	const prefix = code.slice(0, Math.max(0, Math.min(cursor, code.length)));
	const fragment = prefix.match(/[a-zA-Z_][\w]*$/)?.[0] ?? "";
	const names = new Set<string>();
	for (const match of prefix.matchAll(
		/\b(?:def|class|function|const|let|var|import|from|with|as)\s+([a-zA-Z_][\w]*)/g,
	))
		names.add(match[1]);
	for (const resource of resources)
		if (/^[a-zA-Z_][\w]*$/.test(resource.name)) names.add(resource.name);
	return [...names]
		.filter((name) => name !== fragment && name.startsWith(fragment))
		.sort()
		.slice(0, 20)
		.map((name) => request.userCode?.type === "raw" ? name.slice(fragment.length) : name);
};

const service = {
	name: "codeAssistProxy",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(prefix.length);
		if (method === "POST" && rest === "/code-completion") {
			const input = await body();
			try {
				const completions = await aipCompletion(input?.repositoryRid, input);
				return json({ completions: completions ?? completionFor(input ?? {}) });
			} catch {
				return json({ errorCode: "INTERNAL", errorName: "Default:Internal" }, { status: 500 });
			}
		}
		if (method === "GET" && rest.startsWith("/code-completion/settings/")) {
			const rid = decodeURIComponent(
				rest.slice("/code-completion/settings/".length),
			);
			const settings = settingsOf(rid) as { isEnabledByDefault?: boolean };
			return json({ isEnabledByDefault: settings.isEnabledByDefault === true });
		}

		if (rest === "/workspaces" && method === "POST") {
			const req = (await body()) as {
				repositoryRid?: string;
				reuseExisting?: boolean;
			};
			const repositoryRid = req?.repositoryRid ?? null;
			if (typeof repositoryRid === "string") await assertAccess(repositoryRid);
			const existing = req?.reuseExisting ? reusable(repositoryRid) : undefined;
			return json(existing ?? create(repositoryRid));
		}

		if (rest === "/workspaces" && method === "DELETE") {
			const req = (await body()) as { workspaceRid?: string };
			if (req?.workspaceRid && ownedWorkspace(req.workspaceRid)) {
				workspaces.delete(req.workspaceRid);
				documents.delete(req.workspaceRid);
				saveWorkspaces();
				saveDocuments();
			}
			return new Response(null, { status: 204 });
		}

		const single = /^\/workspaces\/([^/]+)$/.exec(rest);
		if (single && method === "GET") {
			const workspaceRid = decodeURIComponent(single[1]);
			const workspace = ownedWorkspace(workspaceRid);
			return workspace ? json(workspace) : notFound(workspaceRid);
		}

		const entry = requireWorkspace(rest);
		if (entry instanceof Response) return entry;
		if (entry) {
			const { workspaceRid, workspace, tail } = entry;
			if (tail === "refresh-token" && method === "POST")
				return json({
					workspaceSecret: workspace.workspaceSecret,
					expiresInSeconds,
				});
			const messageMatch = /^endpoints\/([^/]+)\/messages$/.exec(tail);
			if (messageMatch) {
				const endpointId = decodeURIComponent(messageMatch[1]);
				if (!workspace.endpoints[endpointId]) return notImplemented();
				const endpointInstanceId =
					url.searchParams.get("endpointInstanceId") ?? "default";
				const queue = queueOf(workspaceRid, endpointId, endpointInstanceId);
				if (method === "POST") {
					const messages = (await body()) as unknown;
					for (const message of Array.isArray(messages) ? messages : [messages])
						await handleClientMessage(workspaceRid, queue, message);
					return new Response(null, { status: 204 });
				}
				if (method === "GET") {
					const messages = queue.serverToClient.splice(0);
					saveQueues();
					return json(messages);
				}
			}
			if (tail === "resources" && method === "GET")
				return json(
					resources.map((resource) => ({
						rid: resource.rid,
						name: resource.name,
						type: resource.type,
					})),
				);
			if (tail === "dataset-preview/config" && method === "GET")
				return json({
					enabled: true,
					maxRows: previewLimit(workspace, "datasetPreviewMaxRows", 1000),
				});
			if (tail === "file-preview/config" && method === "GET")
				return json({
					enabled: true,
					maxBytes: previewLimit(workspace, "filePreviewMaxBytes", 1_048_576),
				});
			if (tail === "file-preview/get-file" && method === "POST") {
				const req = await body();
				const datasetRid = await readableDatasetRid(req);
				if (!datasetRid) return datasetNotFound("");
				const filePath =
					req && typeof req === "object" && !Array.isArray(req)
						? String((req as Record<string, unknown>).filePath ?? "")
						: "";
				const file = filesOf(datasetRid).find((item) => item.path === filePath);
				if (!file) return datasetNotFound(datasetRid);
				if (
					file.sizeBytes >
					previewLimit(workspace, "filePreviewMaxBytes", 1_048_576)
				)
					return failedPrecondition("Default:FailedPrecondition", { message: "File preview is too large" });
				return new Response(file.content, {
					headers: { "content-type": "application/octet-stream" },
				});
			}
			if (
				["json", "arrow/metadata", "arrow/metadataV2"].includes(tail) &&
				method === "POST"
			) {
				const req = await body();
				const datasetRid = await readableDatasetRid(req);
				if (!datasetRid) return datasetNotFound("");
				if (tail !== "json") {
					const schema = schemaOf(datasetRid);
					if (!schema) return datasetNotFound(datasetRid);
					const fields = schema.fields.map(fieldView);
					return json({
						rowsInfo: { schema: fields },
						foundryFields: fields,
						foundrySchema: {
							foundryFieldSchemas: fields.map((field) => JSON.stringify(field)),
						},
					});
				}
				const data = await datasetJson(
					datasetRid,
					previewLimit(workspace, "datasetPreviewMaxRows", 1000),
				);
				return data ? json(data) : datasetNotFound(datasetRid);
			}
			if (tail === "arrow" && method === "POST") {
				const datasetRid = await readableDatasetRid(await body());
				if (!datasetRid) return datasetNotFound("");
				const bytes = await datasetArrow(
					datasetRid,
					previewLimit(workspace, "datasetPreviewMaxRows", 1000),
				);
				return bytes
					? new Response(bytes, {
							headers: {
								"content-type": "application/vnd.apache.arrow.stream",
							},
						})
					: datasetNotFound(datasetRid);
			}
			if (
				(tail === "arrow-aggregate" || tail === "json-aggregate") &&
				method === "POST"
			) {
				const req = await body();
				const rid = await readableDatasetRid(req);
				const schema = rid && schemaOf(rid);
				if (!schema || !rid) return datasetNotFound(rid ?? "");
				if (!Array.isArray(req.aggregates) || !req.aggregates.length)
					return invalidArgument();
				const maxRows = previewLimit(workspace, "datasetPreviewMaxRows", 1000);
				try {
					const state = await aggregateState(
						{ plan: scan(rid), fields: schema.fields },
						req,
					);
					const result = await execute(limit(state.plan, maxRows));
					const columns = result.columns.map((col) => col.name);
					if (tail === "json-aggregate")
						return json({
							columns,
							rows: result.rows.map((row) =>
								row.map((v, index) =>
									coerceArrowValue(v, state.fields[index].type),
								),
							),
							foundryFields: state.fields.map(fieldView),
						});
					const arrays = Object.fromEntries(
						columns.map((name, index) => [
							name,
							result.rows.map((row) =>
								coerceArrowValue(row[index], state.fields[index].type),
							),
						]),
					);
					return new Response(tableToIPC(tableFromArrays(arrays), "stream"), {
						headers: { "content-type": "application/vnd.apache.arrow.stream" },
					});
				} catch {
					return invalidArgument("Default:InvalidArgument", { message: "Invalid aggregate" });
				}
			}
			const lsdMatch = /^compute-lsd\/([^/]+)$/.exec(tail);
			if (lsdMatch && method === "POST") {
				const datasetRid = decodeURIComponent(lsdMatch[1]);
				await assertAccess(datasetRid);
				const schema = schemaOf(datasetRid);
				if (!schema) return datasetNotFound(datasetRid);
				const root = { plan: scan(datasetRid), fields: schema.fields };
				const req = await body();
				try {
					const state = await evaluateDescription(
						root,
						req?.setDescription ?? req,
						async () => root,
					);
					if (!state)
						return invalidArgument("Default:InvalidArgument", { field: "setDescription" });
					return json(
						await runState(
							state,
							previewLimit(workspace, "datasetPreviewMaxRows", 1000),
						),
					);
				} catch {
					return invalidArgument("Default:InvalidArgument", { field: "setDescription" });
				}
			}
		}

		if (rest.startsWith("/workspaces")) return notImplemented();
		return undefined;
	},
} satisfies Service;

export default service;
