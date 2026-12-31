import { expect, test } from "bun:test";
import { setSetting } from "../lib/code-repo";
import externalTransforms from "../services/external-transforms-config";
import type { ServerWebSocket } from "bun";
import { tableFromIPC } from "apache-arrow";
import type { Service } from "../router";
import codeAssist, {
	codeAssistDatasetMetadata,
	codeAssistSocketData,
} from "../services/code-assist-proxy";
import graphql from "../services/graphql-gateway";
import { handleGraphqlSubscriptionMessage } from "../services/graphql-subscriptions";
import { files, resources, schemas, transactions } from "../lib/store";

const call = async (
	service: Service,
	path: string,
	method = "GET",
	data?: unknown,
) => {
	const url = new URL(
		path.startsWith(`${service.prefix}/`) ? path : `${service.prefix}${path}`,
		"http://localhost",
	);
	const req = new Request(url, {
		method,
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await service.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: () => req.json().catch(() => ({})),
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const createWorkspace = async () =>
	(await (
		await call(codeAssist, "/workspaces", "POST", {
			repositoryRid: `ri.stemma.main.repository.${crypto.randomUUID()}`,
			reuseExisting: false,
		})
	).json()) as {
		workspaceRid: string;
		workspaceSecret: string;
		repositoryRid: string;
		endpoints: unknown;
	};

test("code assist creates, reuses and reads workspaces by repository", async () => {
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const created = await (
		await call(codeAssist, "/code-assist-proxy/api/workspaces", "POST", {
			repositoryRid,
			contentsProvider: { stemma: { repositoryRid, commitish: "master" } },
			reuseExisting: true,
		})
	).json();
	expect(created.workspaceRid).toStartWith("ri.code-assist.main.workspace.");
	expect(created.expiresInSeconds).toBeGreaterThan(0);
	expect(Object.keys(created.endpoints)).toContain("python");
	const reused = await (
		await call(codeAssist, "/workspaces", "POST", {
			repositoryRid,
			reuseExisting: true,
		})
	).json();
	expect(reused.workspaceRid).toBe(created.workspaceRid);
	const read = await call(codeAssist, `/workspaces/${created.workspaceRid}`);
	expect((await read.json()).workspaceSecret).toBe(created.workspaceSecret);
	expect(
		(
			await call(codeAssist, "/workspaces", "POST", {
				repositoryRid,
				reuseExisting: false,
			})
		).status,
	).toBe(200);
	expect(
		(
			await call(
				codeAssist,
				"/workspaces/ri.code-assist.main.workspace.missing",
			)
		).status,
	).toBe(404);
	expect(
		(
			await call(codeAssist, "/code-assist-proxy/api/workspaces", "DELETE", {
				workspaceRid: created.workspaceRid,
			})
		).status,
	).toBe(204);
	expect(
		(await call(codeAssist, `/workspaces/${created.workspaceRid}`)).status,
	).toBe(404);
});

test("code assist settings query still answers", async () => {
	const response = await call(
		externalTransforms,
		"/external-transforms-preview-config/enabled",
	);
	expect(await response.json()).toBe(false);
	expect(
		await (
			await call(
				externalTransforms,
				"/external-transforms-preview-config/v2/enabled/ri.stemma.main.repository.test",
			)
		).json(),
	).toBe(false);
});

test("code completion derives identifiers from the request", async () => {
	const first = await (
		await call(codeAssist, "/code-assist-proxy/api/code-completion", "POST", {
			userCode: {
				raw: {
					code: "def calculate_total():\n    return cal",
					cursor: 37,
					language: "PYTHON",
				},
			},
		})
	).json();
	expect(first.completions).toContain("calculate_total");
	const second = await (
		await call(codeAssist, "/code-completion", "POST", {
			userCode: {
				raw: {
					code: "def format_name():\n    return for",
					cursor: 34,
					language: "PYTHON",
				},
			},
		})
	).json();
	expect(second.completions).toContain("format_name");
	expect(second.completions).not.toContain("calculate_total");
	const inline = await (
		await call(codeAssist, "/code-assist-proxy/api/code-completion", "POST", {
			userCode: {
				type: "raw",
				raw: {
					code: "def calculate_total():\n    return cal\n",
					cursor: 37,
					language: "PYTHON",
				},
			},
		})
	).json();
	expect(inline.completions).toContain("culate_total");
});

test("completion settings use existing repository settings", async () => {
	const rid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	await setSetting(rid, "isEnabledByDefault", true);
	expect(
		(await (await call(codeAssist, `/code-completion/settings/${rid}`)).json())
			.isEnabledByDefault,
	).toBe(true);
	await setSetting(rid, "isEnabledByDefault", false);
	expect(
		(await (await call(codeAssist, `/code-completion/settings/${rid}`)).json())
			.isEnabledByDefault,
	).toBe(false);
});

test("workspace refresh token and message polling implement endpoint instances", async () => {
	const workspace = await createWorkspace();
	const refresh = await (
		await call(
			codeAssist,
			`/workspaces/${workspace.workspaceRid}/refresh-token`,
			"POST",
		)
	).json();
	expect(refresh.workspaceSecret).toBe(workspace.workspaceSecret);
	const instance = crypto.randomUUID();
	const path = `/workspaces/${workspace.workspaceRid}/endpoints/python/messages?endpointInstanceId=${instance}`;
	expect(
		(
			await call(codeAssist, path, "POST", [
				{ jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
			])
		).status,
	).toBe(204);
	const messages = await (await call(codeAssist, path)).json();
	expect(messages[0].id).toBe(1);
	expect(messages[0].result.capabilities.completionProvider).toEqual({
		triggerCharacters: ["."],
	});
	expect(messages[0].result.capabilities.experimental).toEqual({});
	expect(await (await call(codeAssist, path)).json()).toEqual([]);
});

test("workspace language server returns symbols, definitions, diagnostics and actions", async () => {
	const workspace = await createWorkspace();
	const instance = crypto.randomUUID();
	const path = `/workspaces/${workspace.workspaceRid}/endpoints/python/messages?endpointInstanceId=${instance}`;
	const uri = "file:///src/example.py";
	const text =
		'class Greeter:\n\tdef hello(self):\n        return helper()\n\ndef helper():\n    return "hi"\n';
	expect(
		(
			await call(codeAssist, path, "POST", [
				{
					jsonrpc: "2.0",
					method: "textDocument/didOpen",
					params: {
						textDocument: { uri, languageId: "python", version: 1, text },
					},
				},
				{
					jsonrpc: "2.0",
					id: 2,
					method: "textDocument/completion",
					params: {
						textDocument: { uri },
						position: { line: 2, character: 20 },
					},
				},
				{
					jsonrpc: "2.0",
					id: 3,
					method: "textDocument/documentSymbol",
					params: { textDocument: { uri } },
				},
				{
					jsonrpc: "2.0",
					id: 4,
					method: "workspace/symbol",
					params: { query: "help" },
				},
				{
					jsonrpc: "2.0",
					id: 5,
					method: "textDocument/definition",
					params: {
						textDocument: { uri },
						position: { line: 2, character: 18 },
					},
				},
				{
					jsonrpc: "2.0",
					id: 6,
					method: "textDocument/codeAction",
					params: {
						textDocument: { uri },
						range: {
							start: { line: 1, character: 0 },
							end: { line: 1, character: 1 },
						},
					},
				},
			])
		).status,
	).toBe(204);
	const messages = await (await call(codeAssist, path)).json();
	expect(messages[0].method).toBe("textDocument/publishDiagnostics");
	expect(messages[0].params.diagnostics[0].message).toBe("tab indentation");
	expect(
		messages.find((message) => message.id === 2).result.items,
	).toContainEqual(expect.objectContaining({ label: "helper" }));
	expect(messages.find((message) => message.id === 3).result).toContainEqual(
		expect.objectContaining({ name: "Greeter" }),
	);
	expect(messages.find((message) => message.id === 4).result).toContainEqual(
		expect.objectContaining({ name: "helper" }),
	);
	expect(
		messages.find((message) => message.id === 5).result.range.start.line,
	).toBe(4);
	expect(messages.find((message) => message.id === 6).result[0].title).toBe(
		"Replace tabs with spaces",
	);
});

test("workspace dataset preview and resource endpoints return store data", async () => {
	const workspace = await createWorkspace();
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	resources.push({
		rid,
		name: "code assist dataset",
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [{ name: "name", type: "STRING", nullable: true }],
	});
	transactions.push({
		rid: `${rid}.transaction`,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: new Date().toISOString(),
		closedAt: new Date().toISOString(),
	});
	files.push({
		datasetRid: rid,
		transactionRid: `${rid}.transaction`,
		path: "rows.csv",
		sizeBytes: 15,
		content: "name\nalice\nbob\n",
	});
	const { workspaceRid, repositoryRid } = workspace;
	await setSetting(repositoryRid, "datasetPreviewMaxRows", 1);
	await setSetting(repositoryRid, "filePreviewMaxBytes", 42);
	const read = (path: string, input: unknown) =>
		call(codeAssist, path, "POST", input);
	const input = { arrowDatasetId: rid };
	expect(
		await (await read(`/workspaces/${workspaceRid}/json`, input)).json(),
	).toMatchObject({ columns: ["name"], rows: [["alice"]], isTruncated: true });
	for (const path of [
		`/workspaces/${workspaceRid}/arrow/metadata`,
		`/workspaces/${workspaceRid}/arrow/metadataV2`,
	])
		expect(
			(await (await read(path, input)).json()).rowsInfo.schema[0],
		).toMatchObject({ name: "name", type: "STRING" });
	const agg = { ...input, aggregates: [{ type: "COUNT", alias: "total" }] };
	expect(
		await (
			await read(`/workspaces/${workspaceRid}/json-aggregate`, agg)
		).json(),
	).toMatchObject({ columns: ["total"], rows: [[2]] });
	const bytes = await (
		await read(`/workspaces/${workspaceRid}/arrow-aggregate`, agg)
	).arrayBuffer();
	expect(tableFromIPC(new Uint8Array(bytes)).getChild("total")?.get(0)).toBe(2);
	expect(
		await (
			await read(`/workspaces/${workspaceRid}/compute-lsd/${rid}`, {
				type: "limit",
				limit: 1,
				baseSet: { type: "parentPlaceholder" },
			})
		).json(),
	).toMatchObject({ results: [["alice"]], columns: ["name"] });
	expect(
		await (
			await call(codeAssist, `/workspaces/${workspaceRid}/resources`)
		).json(),
	).toContainEqual(expect.objectContaining({ rid, type: "dataset" }));
	expect(
		await (
			await call(
				codeAssist,
				`/workspaces/${workspaceRid}/dataset-preview/config`,
			)
		).json(),
	).toEqual(expect.objectContaining({ enabled: true, maxRows: 1 }));
	expect(
		await (
			await call(codeAssist, `/workspaces/${workspaceRid}/file-preview/config`)
		).json(),
	).toEqual(expect.objectContaining({ enabled: true, maxBytes: 42 }));
	const file = await call(
		codeAssist,
		`/workspaces/${workspaceRid}/file-preview/get-file`,
		"POST",
		{
			arrowDatasetId: rid,
			filePath: "rows.csv",
		},
	);
	expect(await file.text()).toBe("name\nalice\nbob\n");
	const arrow = await call(
		codeAssist,
		`/workspaces/${workspaceRid}/arrow`,
		"POST",
		{
			arrowDatasetId: rid,
		},
	);
	expect(arrow.headers.get("content-type")).toBe(
		"application/vnd.apache.arrow.stream",
	);
	const table = tableFromIPC(new Uint8Array(await arrow.arrayBuffer()));
	expect(table.numRows).toBe(1);
	expect(table.getChild("name")?.get(0)).toBe("alice");
	expect(codeAssistDatasetMetadata(rid)?.rowsInfo.schema[0].name).toBe("name");
	const graphUrl = new URL("http://localhost/graphql-gateway/api/bulk");
	const graph = await graphql.handle({
		req: new Request(graphUrl),
		url: graphUrl,
		path: graphUrl.pathname,
		method: "POST",
		body: async () => ({
			requests: [
				{
					name: "GetDatasetContentsV2",
					variables: { workspaceRid: workspace.workspaceRid, datasetId: rid },
					query:
						"query GetDatasetContentsV2($workspaceRid: RID!, $datasetId: String!) { codeAssistWorkspace(rid: $workspaceRid) { datasetMetadata(datasetId: $datasetId) { rowsInfo { schema { name } } } } }",
				},
			],
		}),
	});
	const graphLine = (await graph?.text())?.split("\n")[0] ?? "";
	const graphData = JSON.parse(graphLine.slice(5));
	expect(
		graphData.data.codeAssistWorkspace.datasetMetadata.rowsInfo.schema[0].name,
	).toBe("name");
});

test("socket data answers json-rpc initialize over websocket", async () => {
	const workspace = await createWorkspace();
	const url = new URL(
		`http://localhost:5583/code-assist-proxy/ws/api/workspaces/${workspace.workspaceRid}/endpoints/python?endpointInstanceId=a`,
	);
	const data = codeAssistSocketData(url);
	const sent: string[] = [];
	const closed: unknown[] = [];
	const socket = {
		send: (message: string) => sent.push(message),
		close: (code: number, reason: string) => closed.push([code, reason]),
	} as unknown as ServerWebSocket<unknown>;
	data.open(socket);
	data.message(
		socket,
		JSON.stringify({ jsonrpc: "2.0", id: 2, method: "initialize" }),
	);
	expect(JSON.parse(sent[0]).result.serverInfo.name).toBe(
		"fossantir-code-assist",
	);
	expect(closed).toEqual([]);
	codeAssistSocketData(
		new URL(
			"http://localhost:5583/code-assist-proxy/ws/api/workspaces/ri.code-assist.main.workspace.missing/endpoints/python?endpointInstanceId=a",
		),
	).open(socket);
	expect(closed).toEqual([[4002, "workspace endpoint not found"]]);
});

test("graphql subscriptions are answered only for the deployment status operation", () => {
	const sent: string[] = [];
	let closed = false;
	const socket = {
		send: (message: string) => sent.push(message),
		close: () => {
			closed = true;
		},
	};
	handleGraphqlSubscriptionMessage(
		socket,
		JSON.stringify({
			operationName: "NotepadFeedSubscription",
			query: "subscription NotepadFeedSubscription { feed { id } }",
			variables: {},
		}),
	);
	expect(sent).toEqual([]);
	handleGraphqlSubscriptionMessage(
		socket,
		JSON.stringify({
			operationName: "ReadWriteAppDeploymentStatusSubscription",
			query:
				"subscription ReadWriteAppDeploymentStatusSubscription($deploymentRid: RID!) { containerDeploymentStatusUpdated(rid: $deploymentRid) { status { __typename } } }",
			variables: {
				deploymentRid: "ri.foundry-container-service.main.deployment.missing",
			},
		}),
	);
	expect(sent.map((line) => JSON.parse(line))).toEqual([
		{ type: "subscribed" },
		{ data: { __typename: "Query", containerDeploymentStatusUpdated: null } },
	]);
	handleGraphqlSubscriptionMessage(socket, "not json");
	expect(closed).toBe(true);
});
