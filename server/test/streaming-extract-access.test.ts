import { beforeAll, expect, test } from "bun:test";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const member = (username: string): CurrentUser => ({ id: crypto.randomUUID(), username, displayName: username, email: "", isAdmin: false });
const owner = member("owner");
const other = member("other");

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json().catch(() => undefined) };
};

const createSource = async (user: CurrentUser) => {
	const source = await call(user, "POST", "/source-store/source/v2", { name: `stream-${crypto.randomUUID()}`, source: { type: "rest", baseUrl: "https://example.com" } });
	expect(source.status).toBe(200);
	return source.data as string;
};

test("streaming extracts are only readable and writable by the owner of the source", async () => {
	const sourceId = await createSource(owner);
	const created = await call(owner, "POST", "/streaming/extract", { sourceId, streamingExtractName: "orders" });
	expect(created.status).toBe(200);
	const rid = created.data as string;
	for (const [method, path, data] of [
		["GET", `/streaming/extract/${rid}`],
		["GET", `/streaming/extract/${rid}/sdk`],
		["POST", `/streaming/extract/${rid}`, { streamingExtractName: "stolen" }],
		["POST", `/streaming/extract/${rid}/migrateToNewSdk`, {}],
		["POST", `/streaming/extract/${rid}/rollbackToLegacySdk`, {}],
		["DELETE", `/streaming/extract/${rid}`],
		["POST", "/streaming/extract", { sourceId, streamingExtractName: "planted" }],
	] as [string, string, unknown?][])
		expect([method, path, (await call(other, method, path, data)).status]).toEqual([method, path, 403]);
	expect((await call(other, "POST", "/streaming/extracts/get-bulk", [rid])).data).toEqual({});
	expect((await call(other, "POST", "/streaming/extracts/get-for-sources", { sourceIds: [sourceId] })).data).toEqual({ streamingExtracts: { [sourceId]: [] } });
	expect((await call(owner, "POST", "/streaming/extracts/get-for-sources", { sourceIds: [sourceId] })).data).toEqual({ streamingExtracts: { [sourceId]: [rid] } });
	expect((await call(owner, "POST", "/streaming/extracts/get-bulk", [rid])).data[rid].streamingExtractName).toBe("orders");
	expect((await call(owner, "GET", `/streaming/extract/${rid}/sdk`)).data).toBe("legacy");
	expect((await call(owner, "DELETE", `/streaming/extract/${rid}`)).status).toBe(200);
});

test("an extract cannot be moved onto another user's source", async () => {
	const foreign = await createSource(owner);
	const mine = await call(other, "POST", "/streaming/extract", { sourceId: await createSource(other), streamingExtractName: "mine" });
	expect((await call(other, "POST", `/streaming/extract/${mine.data}`, { sourceId: foreign })).status).toBe(403);
	expect((await call(owner, "POST", "/streaming/extracts/get-for-sources", { sourceIds: [foreign] })).data.streamingExtracts[foreign]).toEqual([]);
	expect((await call(other, "DELETE", `/streaming/extract/${mine.data}`)).status).toBe(200);
});

test("only the user who registered an agent can report its heartbeat", async () => {
	const agentId = (await call(owner, "POST", "/agent", { name: "edge" })).data as string;
	for (const path of ["/agent/heartbeat", "/agent/heartbeat2"]) expect((await call(other, "POST", path, { agentId })).status).toBe(403);
	expect((await call(owner, "GET", `/agent/${agentId}/healthstatus`)).data.lastHeartbeat).toBeNull();
	expect((await call(owner, "POST", "/agent/heartbeat", { agentId })).data.status).toBe("HEALTHY");
	expect((await call(owner, "DELETE", `/agent/${agentId}`)).status).toBe(200);
});

test("a member who registers an agent through the agents route can report its heartbeat", async () => {
	const { rid: agentId } = (await call(owner, "POST", "/agents", { name: "edge" })).data;
	expect((await call(other, "POST", "/agent/heartbeat", { agentId })).status).toBe(403);
	expect((await call(owner, "POST", "/agent/heartbeat", { agentId })).data.status).toBe("HEALTHY");
});
