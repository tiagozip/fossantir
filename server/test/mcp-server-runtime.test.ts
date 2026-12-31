import { beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createUser, insertToken, sha256 } from "../lib/accounts";
import { resetRateLimits, setRateLimitOverride } from "../lib/rate-limit";
import { schemaOf } from "../lib/store";
import mcpServiceApi from "../services/mcp-service-api";

let token = "";
let sessionId = "";
let nextId = 1;

const post = async (body: unknown, headers: Record<string, string> = {}, auth = true) => {
	const url = new URL("http://localhost/mcp/api");
	const raw = typeof body === "string" ? body : JSON.stringify(body);
	const response = await mcpServiceApi.handle({
		req: new Request(url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				...(auth ? { authorization: `Bearer ${token}` } : {}),
				...headers,
			},
			body: raw,
		}),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => body,
	});
	if (!response) throw new Error("not handled");
	return response;
};

const rpc = async (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
	const response = await post(
		{ jsonrpc: "2.0", id: nextId++, method, params },
		{ "mcp-session-id": sessionId, ...headers },
	);
	return (await response.json()) as Record<string, any>;
};

const call = async (name: string, args: Record<string, unknown> = {}) => {
	const reply = await rpc("tools/call", { name, arguments: args });
	return reply.result as { isError?: boolean; content: { text: string }[]; structuredContent?: any };
};

beforeAll(async () => {
	const user = await createUser({ username: `mcp-${randomUUID().slice(0, 8)}` });
	token = `mcp.runtime.${randomUUID()}`;
	await insertToken({
		id: randomUUID(),
		userId: user.id,
		name: "mcp runtime test",
		description: "",
		hash: sha256(token),
		clientId: "mcp-test",
		state: "ENABLED",
		expiresAt: Date.now() + 3_600_000,
	});
});

test("rejects requests without a valid bearer token", async () => {
	const missing = await post({ jsonrpc: "2.0", id: 1, method: "ping" }, {}, false);
	expect(missing.status).toBe(401);
	expect(missing.headers.get("www-authenticate")).toBe("Bearer");
	const bad = await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: "Bearer not.a.token" });
	expect(bad.status).toBe(401);
});

test("a request without a session id is refused", async () => {
	const response = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
	expect(response.status).toBe(400);
	const body = await response.json();
	expect(body.error.code).toBe(-32600);
	expect(body.error.message).toContain("Mcp-Session-Id");
});

test("a request with an unknown session id is a 404", async () => {
	const response = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { "mcp-session-id": randomUUID() });
	expect(response.status).toBe(404);
	expect((await response.json()).error.code).toBe(-32001);
});

test("initialize negotiates the protocol version and issues a session id", async () => {
	const unknownVersion = await post({
		jsonrpc: "2.0",
		id: 1,
		method: "initialize",
		params: { protocolVersion: "1999-01-01", capabilities: {}, clientInfo: { name: "t", version: "1" } },
	});
	expect((await unknownVersion.json()).result.protocolVersion).toBe("2025-11-25");

	const response = await post({
		jsonrpc: "2.0",
		id: 2,
		method: "initialize",
		params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } },
	});
	expect(response.status).toBe(200);
	sessionId = response.headers.get("mcp-session-id") ?? "";
	expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
	const body = await response.json();
	expect(body.result.protocolVersion).toBe("2025-03-26");
	expect(body.result.capabilities.tools).toBeDefined();
	expect(body.result.capabilities.resources).toBeDefined();
	expect(body.result.serverInfo.name).toBe("fossantir");

	const initialized = await post(
		{ jsonrpc: "2.0", method: "notifications/initialized" },
		{ "mcp-session-id": sessionId },
	);
	expect(initialized.status).toBe(202);
});

test("ping answers an empty result", async () => {
	expect((await rpc("ping")).result).toEqual({});
});

test("another user cannot reuse the session", async () => {
	const other = await createUser({ username: `mcp-other-${randomUUID().slice(0, 8)}` });
	const otherToken = `mcp.other.${randomUUID()}`;
	await insertToken({
		id: randomUUID(),
		userId: other.id,
		name: "mcp other",
		description: "",
		hash: sha256(otherToken),
		clientId: "mcp-test",
		state: "ENABLED",
		expiresAt: Date.now() + 3_600_000,
	});
	const response = await post(
		{ jsonrpc: "2.0", id: 1, method: "ping" },
		{ "mcp-session-id": sessionId, authorization: `Bearer ${otherToken}` },
	);
	expect(response.status).toBe(404);
});

test("tools/list generates query, get and action tools from the ontology", async () => {
	const { tools } = (await rpc("tools/list")).result as { tools: { name: string; inputSchema: any }[] };
	const names = tools.map((t) => t.name);
	expect(names).toContain("query_flights");
	expect(names).toContain("get_flights");
	expect(names).toContain("action_create-flights");
	expect(names).toContain("action_modify-flights");
	expect(names).toContain("action_delete-flights");
	expect(names).toContain("run_sql");
	for (const name of names) expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
	const query = tools.find((t) => t.name === "query_flights");
	const fields = schemaOf("ri.foundry.main.dataset.flights")?.fields ?? [];
	expect(Object.keys(query?.inputSchema.properties.where.properties)).toEqual(fields.map((f) => f.name));
	const sql = tools.find((t) => t.name === "run_sql");
	expect(sql?.inputSchema.required).toEqual(["dataset", "query"]);
});

test("query, create, get and delete go through the ontology", async () => {
	const fields = schemaOf("ri.foundry.main.dataset.flights")?.fields ?? [];
	const key = fields[0].name;
	const listed = await call("query_flights", { limit: 3 });
	expect(listed.isError).toBeUndefined();
	expect(listed.structuredContent.count).toBeLessThanOrEqual(3);
	expect(listed.structuredContent.primaryKey).toBe(key);

	const pk = String(900000000 + Math.floor(Math.random() * 90000000));
	const created = await call("action_create-flights", { [key]: pk });
	expect(created.isError).toBeUndefined();
	expect(created.structuredContent.actionRid).toMatch(/^ri\.actions\.main\.action\./);

	const found = await call("query_flights", { where: { [key]: pk } });
	expect(found.structuredContent.total).toBe(1);
	expect(found.structuredContent.objects[0][key]).toBe(pk);

	const fetched = await call("get_flights", { primaryKey: pk });
	expect(fetched.structuredContent.object[key]).toBe(pk);

	const duplicate = await call("action_create-flights", { [key]: pk });
	expect(duplicate.isError).toBe(true);

	const removed = await call("action_delete-flights", { objectRid: `ri.phonograph2-objects.main.object.flights.${pk}` });
	expect(removed.isError).toBeUndefined();
	const gone = await call("get_flights", { primaryKey: pk });
	expect(gone.isError).toBe(true);
});

test("query validates its arguments", async () => {
	const unknown = await call("query_flights", { where: { nope: 1 } });
	expect(unknown.isError).toBe(true);
	expect(unknown.content[0].text).toContain("unknown properties");
	const badLimit = await call("query_flights", { limit: -1 });
	expect(badLimit.isError).toBe(true);
	const missing = await call("get_flights", {});
	expect(missing.isError).toBe(true);
	expect(missing.content[0].text).toContain("primaryKey");
});

test("run_sql runs a read-only select and refuses writes", async () => {
	const result = await call("run_sql", { dataset: "flights", query: "select count(*) as n from dataset" });
	expect(result.isError).toBeUndefined();
	expect(result.structuredContent.columns).toEqual(["n"]);
	expect(result.structuredContent.rows[0][0]).toBeGreaterThan(0);
	const write = await call("run_sql", { dataset: "flights", query: "delete from dataset" });
	expect(write.isError).toBe(true);
	const stacked = await call("run_sql", { dataset: "flights", query: "select 1; select 2" });
	expect(stacked.isError).toBe(true);
	const unknown = await call("run_sql", { dataset: "no-such-dataset", query: "select 1" });
	expect(unknown.isError).toBe(true);
});

test("an unknown tool name is a JSON-RPC invalid params error", async () => {
	const reply = await rpc("tools/call", { name: "no_such_tool", arguments: {} });
	expect(reply.error.code).toBe(-32602);
	expect(reply.error.message).toContain("no_such_tool");
	expect(reply.result).toBeUndefined();
});

test("an unknown method is a method not found error", async () => {
	const reply = await rpc("prompts/list");
	expect(reply.error.code).toBe(-32601);
});

test("resources/list and resources/read expose object types and datasets", async () => {
	const { resources } = (await rpc("resources/list")).result as { resources: { uri: string }[] };
	const uris = resources.map((r) => r.uri);
	expect(uris).toContain("fossantir://objects/flights");
	expect(uris).toContain("fossantir://datasets/flights");
	const read = (await rpc("resources/read", { uri: "fossantir://objects/flights" })).result;
	const body = JSON.parse(read.contents[0].text);
	expect(body.name).toBe("flights");
	expect(body.fields.length).toBeGreaterThan(0);
	expect(body.sample.length).toBeGreaterThan(0);
	const missing = await rpc("resources/read", { uri: "fossantir://objects/none" });
	expect(missing.error.code).toBe(-32002);
});

test("responses use SSE when only text/event-stream is accepted", async () => {
	const response = await post(
		{ jsonrpc: "2.0", id: 99, method: "ping" },
		{ "mcp-session-id": sessionId, accept: "text/event-stream" },
	);
	expect(response.headers.get("content-type")).toBe("text/event-stream");
	const text = await response.text();
	expect(text.startsWith("event: message\ndata: ")).toBe(true);
	expect(JSON.parse(text.split("data: ")[1]).id).toBe(99);
});

test("batches answer each request and skip notifications", async () => {
	const response = await post(
		[
			{ jsonrpc: "2.0", id: 1, method: "ping" },
			{ jsonrpc: "2.0", method: "notifications/initialized" },
			{ jsonrpc: "2.0", id: 2, method: "tools/list" },
		],
		{ "mcp-session-id": sessionId },
	);
	const body = await response.json();
	expect(body.map((r: { id: number }) => r.id)).toEqual([1, 2]);
});

test("malformed json is a parse error and bad protocol versions are refused", async () => {
	const parse = await post("{nope", { "mcp-session-id": sessionId });
	expect(parse.status).toBe(400);
	expect((await parse.json()).error.code).toBe(-32700);
	const version = await post(
		{ jsonrpc: "2.0", id: 1, method: "ping" },
		{ "mcp-session-id": sessionId, "mcp-protocol-version": "1999-01-01" },
	);
	expect(version.status).toBe(400);
});

test("other subpaths stay not found and cross-origin calls are refused", async () => {
	const url = new URL("http://localhost/mcp/api/ri.mcp.main.server.missing");
	const response = await mcpServiceApi.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({}),
	});
	expect(response?.status).toBe(404);
	const endpoint = new URL("http://localhost/mcp/api");
	const foreign = await mcpServiceApi.handle({
		req: new Request(endpoint, { method: "POST", headers: { origin: "http://evil.example" } }),
		url: endpoint,
		path: endpoint.pathname,
		method: "POST",
		body: async () => ({}),
	});
	expect(foreign?.status).toBe(403);
});

test("delete ends the session", async () => {
	const url = new URL("http://localhost/mcp/api");
	const response = await mcpServiceApi.handle({
		req: new Request(url, {
			method: "DELETE",
			headers: { authorization: `Bearer ${token}`, "mcp-session-id": sessionId },
		}),
		url,
		path: url.pathname,
		method: "DELETE",
		body: async () => ({}),
	});
	expect(response?.status).toBe(204);
	const after = await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { "mcp-session-id": sessionId });
	expect(after.status).toBe(404);
});

test("mcp requests are rate limited per user", async () => {
	resetRateLimits();
	setRateLimitOverride("mcp", { limit: 2, windowMs: 60_000 });
	try {
		const ping = { jsonrpc: "2.0", id: nextId++, method: "ping" };
		expect((await post(ping, { "mcp-session-id": sessionId })).status).not.toBe(429);
		expect((await post(ping, { "mcp-session-id": sessionId })).status).not.toBe(429);
		const limited = await post(ping, { "mcp-session-id": sessionId });
		expect(limited.status).toBe(429);
		expect(limited.headers.get("retry-after")).toBeTruthy();
	} finally {
		resetRateLimits();
	}
});
