import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import objectsWriteback, { actionDatasetOf, allActionTypes } from "../services/objects-writeback";
import { assertAccess, authorize, READ, readabilityFor, WRITE } from "./access";
import { fileRecords, findRecord, pageRecords, queryRecords, recordsOf } from "./dataset-records";
import { isVirtual } from "./dataset-rows";
import { type Field, resources, schemaOf } from "./store";

type Rpc = {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: Record<string, any>;
};

type ToolResult = {
	content: { type: "text"; text: string }[];
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
};

type Tool = {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	run: (args: Record<string, any>) => Promise<ToolResult> | ToolResult;
};

type McpSession = {
	userId: string;
	protocolVersion: string;
	touchedAt: number;
};

export const supportedVersions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export const rpcCodes = {
	parse: -32700,
	invalidRequest: -32600,
	methodNotFound: -32601,
	invalidParams: -32602,
	internal: -32603,
	resourceNotFound: -32002,
	sessionNotFound: -32001,
};

const sessionIdleMs = 60 * 60 * 1000;
const maxSessions = 1000;
const maxRows = 1000;
const defaultLimit = 50;
const sessions = new Map<string, McpSession>();

const sweep = () => {
	const cutoff = Date.now() - sessionIdleMs;
	for (const [id, session] of sessions) if (session.touchedAt < cutoff) sessions.delete(id);
	while (sessions.size >= maxSessions) {
		const oldest = sessions.keys().next().value;
		if (oldest === undefined) return;
		sessions.delete(oldest);
	}
};

const slug = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "_");
const toolName = (prefix: string, value: string) => `${prefix}_${slug(value)}`.slice(0, 64);

const textResult = (value: unknown, isError = false): ToolResult => {
	const structured =
		typeof value === "object" && value !== null && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: undefined;
	return {
		content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
		...(structured && !isError ? { structuredContent: structured } : {}),
		...(isError ? { isError: true } : {}),
	};
};

const jsonType = (type: string) => {
	const t = type.toUpperCase();
	if (t === "BOOLEAN") return "boolean";
	if (t === "INTEGER" || t === "LONG" || t === "SHORT" || t === "BYTE") return "integer";
	if (t === "DOUBLE" || t === "FLOAT" || t.startsWith("DECIMAL")) return "number";
	return "string";
};

const sqliteAffinity = (type: string) => {
	const kind = jsonType(type);
	if (kind === "integer" || kind === "boolean") return "INTEGER";
	return kind === "number" ? "REAL" : "TEXT";
};

const parameterSchema = (type: unknown) => {
	const kind = (type as { type?: string } | undefined)?.type ?? "string";
	if (kind === "boolean") return { type: "boolean" };
	if (kind === "integer" || kind === "long" || kind === "short") return { type: "integer" };
	if (kind === "double" || kind === "float" || kind === "decimal") return { type: "number" };
	if (kind === "string" || kind === "objectReference" || kind === "timestamp" || kind === "date")
		return { type: "string" };
	return {};
};

type ObjectType = { id: string; datasetRid: string; primaryKey: string; fields: Field[] };

const objectTypes = async (): Promise<ObjectType[]> => {
	const readable = await readabilityFor();
	return resources
		.filter(
			(r) =>
				r.type === "dataset" &&
				!r.rid.startsWith("ri.foundry.main.dataset.writeback-") &&
				readable(r.rid),
		)
		.flatMap((r) => {
			const fields = schemaOf(r.rid)?.fields;
			if (!fields?.length) return [];
			return [{ id: r.name, datasetRid: r.rid, primaryKey: fields[0].name, fields }];
		});
};

const readable = async (rid: string) => (await authorize(rid, READ)).allowed;

const findDataset = async (ref: unknown) => {
	if (typeof ref !== "string") return undefined;
	const readable = await readabilityFor();
	return resources.find(
		(r) => r.type === "dataset" && (r.rid === ref || r.name === ref) && readable(r.rid),
	);
};

const intArg = (value: unknown, fallback: number, max: number) => {
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return undefined;
	return Math.min(value, max);
};

const queryObjects = async (type: ObjectType, args: Record<string, any>) => {
	if (!(await readable(type.datasetRid))) return textResult("dataset not found", true);
	const where = args.where ?? {};
	if (typeof where !== "object" || Array.isArray(where)) return textResult("where must be an object", true);
	const unknown = Object.keys(where).filter((key) => !type.fields.some((f) => f.name === key));
	if (unknown.length) return textResult(`unknown properties: ${unknown.join(", ")}`, true);
	const limit = intArg(args.limit, defaultLimit, maxRows);
	const offset = intArg(args.offset, 0, Number.MAX_SAFE_INTEGER);
	if (limit === undefined || offset === undefined)
		return textResult("limit and offset must be non-negative integers", true);
	if (args.orderBy !== undefined && !type.fields.some((f) => f.name === args.orderBy))
		return textResult(`unknown property: ${args.orderBy}`, true);
	if (isVirtual(type.datasetRid)) {
		const { rows, total } = await queryRecords(type.datasetRid, {
			where: Object.fromEntries(Object.entries(where).map(([key, value]) => [key, String(value)])),
			offset,
			size: limit,
			orderBy: typeof args.orderBy === "string" ? args.orderBy : undefined,
			desc: args.direction === "desc",
		}).catch(() => ({ rows: [], total: 0 }));
		return textResult({
			objectType: type.id,
			primaryKey: type.primaryKey,
			total,
			count: rows.length,
			objects: rows,
		});
	}
	const rows = fileRecords(type.datasetRid).filter((row) =>
		Object.entries(where).every(([key, value]) => row[key] === String(value)),
	);
	if (typeof args.orderBy === "string") {
		const kind = jsonType(type.fields.find((f) => f.name === args.orderBy)?.type ?? "STRING");
		const column = args.orderBy;
		const direction = args.direction === "desc" ? -1 : 1;
		rows.sort((a, b) => {
			const left = a[column] ?? "";
			const right = b[column] ?? "";
			if (kind === "integer" || kind === "number") return (Number(left) - Number(right)) * direction;
			return left.localeCompare(right) * direction;
		});
	}
	const page = rows.slice(offset, offset + limit);
	return textResult({
		objectType: type.id,
		primaryKey: type.primaryKey,
		total: rows.length,
		count: page.length,
		objects: page,
	});
};

const getObject = async (type: ObjectType, args: Record<string, any>) => {
	if (!(await readable(type.datasetRid))) return textResult("dataset not found", true);
	if (args.primaryKey === undefined || args.primaryKey === null)
		return textResult("primaryKey is required", true);
	const row = await findRecord(type.datasetRid, type.primaryKey, String(args.primaryKey)).catch(() => undefined);
	if (!row) return textResult(`${type.id} ${args.primaryKey} not found`, true);
	return textResult({ objectType: type.id, object: row });
};

const objectTools = async (): Promise<Tool[]> =>
	(await objectTypes()).flatMap((type) => {
		const properties = Object.fromEntries(
			type.fields.map((f) => [f.name, { type: jsonType(f.type), description: f.type }]),
		);
		const names = type.fields.map((f) => f.name);
		return [
			{
				name: toolName("query", type.id),
				description: `Query ${type.id} objects. where matches properties by equality. Returns at most ${maxRows} objects.`,
				inputSchema: {
					type: "object",
					properties: {
						where: { type: "object", properties, additionalProperties: false },
						orderBy: { type: "string", enum: names },
						direction: { type: "string", enum: ["asc", "desc"] },
						limit: { type: "integer", minimum: 0, maximum: maxRows, default: defaultLimit },
						offset: { type: "integer", minimum: 0, default: 0 },
					},
					additionalProperties: false,
				},
				run: (args) => queryObjects(type, args),
			},
			{
				name: toolName("get", type.id),
				description: `Get one ${type.id} object by its primary key ${type.primaryKey}.`,
				inputSchema: {
					type: "object",
					properties: { primaryKey: { type: jsonType(type.fields[0].type) } },
					required: ["primaryKey"],
					additionalProperties: false,
				},
				run: (args) => getObject(type, args),
			},
		];
	});

type ActionDef = ReturnType<typeof allActionTypes>[number];

const applyAction = async (def: ActionDef, args: Record<string, any>): Promise<ToolResult> => {
	const target = actionDatasetOf(def.metadata.rid);
	if (target) await assertAccess(target, WRITE);
	const body = { actionTypeRid: def.metadata.rid, parameters: args };
	const url = new URL("http://localhost/actions/api/actionsV2");
	const response = await objectsWriteback.handle({
		req: new Request(url, { method: "POST", body: JSON.stringify(body) }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => body,
	});
	if (!response) return textResult("actions service did not answer", true);
	const payload = (await response.json()) as Record<string, any>;
	if (!response.ok) return textResult(payload.parameters?.message ?? payload.errorName ?? "action failed", true);
	const success = payload.outcome?.success;
	if (!success) return textResult(payload, true);
	return textResult({
		actionRid: success.actionRid,
		actionType: def.metadata.apiName,
		editedObjectTypes: success.actionEdits?.compactEditsData?.editedObjectTypes ?? [],
	});
};

const actionTools = async (): Promise<Tool[]> => {
	const readable = await readabilityFor();
	return allActionTypes()
		.filter((def) => {
			const dataset = actionDatasetOf(def.metadata.rid);
			return !dataset || readable(dataset);
		})
		.map((def) => {
		const params = Object.values(def.metadata.parameters) as {
			id: string;
			type: unknown;
			displayMetadata?: { description?: string | null };
		}[];
		return {
			name: toolName("action", def.metadata.apiName),
			description: `${def.metadata.displayMetadata?.description ?? def.metadata.apiName}. Applies the ${def.metadata.apiName} action type.`,
			inputSchema: {
				type: "object",
				properties: Object.fromEntries(
					params.map((p) => [
						p.id,
						{ ...parameterSchema(p.type), description: p.displayMetadata?.description ?? p.id },
					]),
				),
				additionalProperties: false,
			},
			run: (args) => applyAction(def, args),
			};
		});
};

const loadTable = (db: Database, name: string, fields: Field[], rows: Record<string, string>[]) => {
	const header = fields.length ? fields.map((f) => f.name) : Object.keys(rows[0] ?? {});
	if (!header.length) {
		db.run(`CREATE TABLE "${name}" ("_empty" TEXT)`);
		return;
	}
	const kinds = header.map((col) => sqliteAffinity(fields.find((f) => f.name === col)?.type ?? "STRING"));
	const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
	db.run(`CREATE TABLE ${quote(name)} (${header.map((col, i) => `${quote(col)} ${kinds[i]}`).join(", ")})`);
	const insert = db.query(`INSERT INTO ${quote(name)} VALUES (${header.map(() => "?").join(", ")})`);
	for (const row of rows) {
		insert.run(
			...header.map((col, i) => {
				const raw = row[col] ?? "";
				if (raw === "") return null;
				if (kinds[i] === "TEXT") return raw;
				const n = kinds[i] === "INTEGER" ? Number.parseInt(raw, 10) : Number.parseFloat(raw);
				return Number.isNaN(n) ? raw : n;
			}),
		);
	}
};

const runSql: Tool = {
	name: "run_sql",
	description: `Run one read-only SELECT or WITH statement over a dataset. The dataset is the table named dataset. Returns at most ${maxRows} rows.`,
	inputSchema: {
		type: "object",
		properties: {
			dataset: { type: "string", description: "dataset rid or name" },
			query: { type: "string", description: "a SELECT or WITH statement over the table dataset" },
		},
		required: ["dataset", "query"],
		additionalProperties: false,
	},
	run: async (args) => {
		const resource = await findDataset(args.dataset);
		if (!resource || !(await readable(resource.rid))) return textResult(`unknown dataset: ${args.dataset}`, true);
		const query = typeof args.query === "string" ? args.query.trim().replace(/;+\s*$/, "") : "";
		if (!query) return textResult("query is required", true);
		if (!/^(select|with)\b/i.test(query) || query.includes(";"))
			return textResult("only a single SELECT or WITH statement is allowed", true);
		const rows = await recordsOf(resource.rid);
		const db = new Database(":memory:");
		try {
			loadTable(db, "dataset", schemaOf(resource.rid)?.fields ?? [], rows);
			db.run("PRAGMA query_only = 1");
			const stmt = db.query(query);
			const all = stmt.values() as unknown[][];
			const page = all.slice(0, maxRows);
			return textResult({
				columns: (stmt as unknown as { columnNames?: string[] }).columnNames ?? [],
				rows: page,
				rowCount: page.length,
				truncated: all.length > page.length,
			});
		} catch (e) {
			return textResult((e as Error).message, true);
		} finally {
			db.close();
		}
	},
};

const allTools = async (): Promise<Tool[]> => [
	...(await objectTools()),
	...(await actionTools()),
	runSql,
];

const objectUri = (id: string) => `fossantir://objects/${encodeURIComponent(id)}`;
const datasetUri = (name: string) => `fossantir://datasets/${encodeURIComponent(name)}`;

const listResources = async () => {
	const visible = new Set(await Promise.all(resources.filter((r) => r.type === "dataset").map(async (r) => (await readable(r.rid)) ? r.rid : undefined)));
	const canRead = await readabilityFor();
	return [
		...(await objectTypes()).filter((t) => visible.has(t.datasetRid)).map((t) => ({
			uri: objectUri(t.id), name: `object type ${t.id}`,
			description: `Properties and a sample of ${t.id} objects`, mimeType: "application/json",
		})),
		...resources.filter((r) => r.type === "dataset" && visible.has(r.rid) && canRead(r.rid)).map((r) => ({
			uri: datasetUri(r.name), name: `dataset ${r.name}`,
			description: `Schema and a sample of rows of ${r.name}`, mimeType: "application/json",
		})),
	];
};

const readResource = async (uri: string) => {
	const match = /^fossantir:\/\/(objects|datasets)\/(.+)$/.exec(uri);
	if (!match) return undefined;
	const id = decodeURIComponent(match[2]);
	const rid =
		match[1] === "objects"
			? (await objectTypes()).find((t) => t.id === id)?.datasetRid
			: (await findDataset(id))?.rid;
	if (!rid || !(await readable(rid))) return undefined;
	const rows = await pageRecords(rid, { offset: 0, size: defaultLimit });
	return {
		uri,
		mimeType: "application/json",
		text: JSON.stringify({ name: id, fields: schemaOf(rid)?.fields ?? [], sample: rows }, null, 2),
	};
};

const ok = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: Rpc["id"], code: number, message: string) => ({
	jsonrpc: "2.0",
	id: id ?? null,
	error: { code, message },
});

const dispatch = async (msg: Rpc) => {
	const { id, method, params } = msg;
	if (method === "ping") return ok(id, {});
	if (method === "tools/list") {
		const types = await objectTypes();
		const hidden = new Set(await Promise.all(types.map(async (type) => (await readable(type.datasetRid)) ? undefined : type.id)));
		return ok(id, { tools: (await allTools())
			.filter((tool) => !types.some((type) => hidden.has(type.id) && (tool.name === toolName("query", type.id) || tool.name === toolName("get", type.id))))
			.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
	}
	if (method === "tools/call") {
		if (typeof params?.name !== "string") return fail(id, rpcCodes.invalidParams, "tool name is required");
		const tool = (await allTools()).find((t) => t.name === params.name);
		if (!tool) return fail(id, rpcCodes.invalidParams, `unknown tool: ${params.name}`);
		const args = params.arguments ?? {};
		if (typeof args !== "object" || Array.isArray(args))
			return fail(id, rpcCodes.invalidParams, "arguments must be an object");
		const required = (tool.inputSchema.required as string[] | undefined) ?? [];
		const missing = required.filter((key) => args[key] === undefined);
		if (missing.length) return ok(id, textResult(`missing arguments: ${missing.join(", ")}`, true));
		try {
			return ok(id, await tool.run(args));
		} catch (e) {
			return ok(id, textResult((e as Error).message, true));
		}
	}
	if (method === "resources/list") return ok(id, { resources: await listResources() });
	if (method === "resources/templates/list")
		return ok(id, {
			resourceTemplates: [
				{ uriTemplate: "fossantir://objects/{type}", name: "object type", mimeType: "application/json" },
				{ uriTemplate: "fossantir://datasets/{name}", name: "dataset", mimeType: "application/json" },
			],
		});
	if (method === "resources/read") {
		if (typeof params?.uri !== "string") return fail(id, rpcCodes.invalidParams, "uri is required");
		const contents = await readResource(params.uri);
		if (!contents) return fail(id, rpcCodes.resourceNotFound, `resource not found: ${params.uri}`);
		return ok(id, { contents: [contents] });
	}
	return fail(id, rpcCodes.methodNotFound, `method not found: ${method}`);
};

const isRequest = (msg: Rpc) => msg?.jsonrpc === "2.0" && typeof msg.method === "string" && msg.id !== undefined;
const isNotification = (msg: Rpc) => msg?.jsonrpc === "2.0" && typeof msg.method === "string" && msg.id === undefined;
const isResponse = (msg: Rpc) =>
	msg?.jsonrpc === "2.0" && msg.method === undefined && msg.id !== undefined && ("result" in msg || "error" in msg);

const reply = (req: Request, payload: unknown, headers: Record<string, string> = {}) => {
	const accept = req.headers.get("accept") ?? "";
	if (accept.includes("text/event-stream") && !accept.includes("application/json"))
		return new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, {
			headers: { "content-type": "text/event-stream", "cache-control": "no-cache", ...headers },
		});
	return new Response(JSON.stringify(payload), {
		headers: { "content-type": "application/json", ...headers },
	});
};

const errorResponse = (status: number, code: number, message: string) =>
	new Response(JSON.stringify(fail(null, code, message)), {
		status,
		headers: { "content-type": "application/json" },
	});

const initialize = (msg: Rpc, userId: string) => {
	const asked = msg.params?.protocolVersion;
	const protocolVersion = supportedVersions.includes(asked) ? asked : supportedVersions[0];
	sweep();
	const sessionId = randomUUID();
	sessions.set(sessionId, { userId, protocolVersion, touchedAt: Date.now() });
	return {
		sessionId,
		result: ok(msg.id, {
			protocolVersion,
			capabilities: {
				tools: { listChanged: false },
				resources: { subscribe: false, listChanged: false },
			},
			serverInfo: { name: "fossantir", title: "fossantir ontology", version: "0.1.0" },
			instructions:
				"Tools are generated from the ontology: query_<type> and get_<type> read objects, action_<name> applies an action type, run_sql runs a read-only SELECT over a dataset.",
		}),
	};
};

const sessionFailure = (req: Request, userId: string) => {
	const id = req.headers.get("mcp-session-id");
	if (!id) return errorResponse(400, rpcCodes.invalidRequest, "missing Mcp-Session-Id header");
	const session = sessions.get(id);
	if (!session || session.userId !== userId)
		return errorResponse(404, rpcCodes.sessionNotFound, "unknown or expired session");
	const version = req.headers.get("mcp-protocol-version");
	if (version && !supportedVersions.includes(version))
		return errorResponse(400, rpcCodes.invalidRequest, `unsupported protocol version: ${version}`);
	session.touchedAt = Date.now();
	return undefined;
};

export const handleMcp = async (req: Request, userId: string): Promise<Response> => {
	if (req.method === "GET") return new Response(null, { status: 405, headers: { allow: "POST, DELETE" } });
	if (req.method === "DELETE") {
		const failure = sessionFailure(req, userId);
		if (failure) return failure;
		sessions.delete(req.headers.get("mcp-session-id") as string);
		return new Response(null, { status: 204 });
	}
	if (req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST, DELETE" } });
	const raw = await req.text().catch(() => "");
	let parsed: Rpc | Rpc[];
	try {
		parsed = JSON.parse(raw);
	} catch {
		return errorResponse(400, rpcCodes.parse, "parse error");
	}
	const batch = Array.isArray(parsed);
	const messages = batch ? parsed : [parsed];
	if (!messages.length) return errorResponse(400, rpcCodes.invalidRequest, "empty batch");
	const first = messages.find(isRequest);
	if (first?.method === "initialize") {
		if (batch) return errorResponse(400, rpcCodes.invalidRequest, "initialize must not be batched");
		const { sessionId, result } = initialize(first, userId);
		return reply(req, result, { "mcp-session-id": sessionId });
	}
	const failure = sessionFailure(req, userId);
	if (failure) return failure;
	const results = await Promise.all(
		messages.map(async (msg) => {
			if (isNotification(msg) || isResponse(msg)) return undefined;
			if (!isRequest(msg)) return fail(msg?.id, rpcCodes.invalidRequest, "invalid request");
			return dispatch(msg);
		}),
	);
	const replies = results.filter((r) => r !== undefined);
	if (!replies.length) return new Response(null, { status: 202 });
	return reply(req, batch ? replies : replies[0]);
};
