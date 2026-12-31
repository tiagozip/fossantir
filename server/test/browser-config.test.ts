import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { org } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const scope = { type: "organization", organization: org.rid };
const call = async (path: string, method = "PUT", input: unknown = {}) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(input),
	}), url, url.pathname);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.json() };
};

test("browser configuration persists revisions and supports every document read", async () => {
	const documentId = `browser-${crypto.randomUUID()}`;
	const write = (content: unknown, ifLatestVersion?: number) => call("/application/configs/custom/appconfig-browser-config/write", "PUT", {
		scope, intent: { updateDocument: documentId }, writePayload: { content, metadata: { message: "browser update", ifLatestVersion } },
	});
	expect((await write({ home: "compass" })).body.history.version).toBe(1);
	expect((await write({ home: "datasets" }, 1)).body.history.version).toBe(2);
	expect((await write({ home: "stale" }, 1)).status).toBe(409);
	const stored = await kvGet<Record<string, { content: unknown }[]>>("app-config", "documents");
	expect(stored?.[`appconfig-browser-config|organization:${org.rid}|${documentId}`][0].content).toEqual({ home: "datasets" });
	expect((await call(`/application/configs/custom/appconfig-browser-config/document/${documentId}`, "GET")).body.content).toEqual({ home: "datasets" });
	expect((await call(`/application/configs/custom/appconfig-browser-config/document/${documentId}`, "GET")).body.metadata.locator.version).toBe(2);
	expect((await call(`/application/configs/custom/appconfig-browser-config/document/${documentId}/1`, "GET")).body.content).toEqual({ home: "compass" });
	expect((await call(`/application/configs/custom/appconfig-browser-config/document/${documentId}/999`, "GET")).status).toBe(404);
	expect((await call("/application/configs/custom/appconfig-browser-config/document/load", "PUT", { documentId, scope, version: 1 })).body.content).toEqual({ home: "compass" });
	const history = (await call(`/application/configs/custom/appconfig-browser-config/document/${documentId}/history?pageSize=1`, "GET")).body;
	expect(history.history.map((item: { history: { version: number } }) => item.history.version)).toEqual([2]);
	expect(history.pagingToken).toBe("2");
	const older = (await call("/application/configs/custom/appconfig-browser-config/document/history", "PUT", { documentId, scope, startingAfterVersion: 2 })).body;
	expect(older.history.map((item: { history: { version: number } }) => item.history.version)).toEqual([1]);
	const listed = (await call("/application/configs/custom/appconfig-browser-config/document", "PUT", { scope })).body.documents;
	expect(listed.some((item: { locator: { documentId: string } }) => item.locator.documentId === documentId)).toBe(true);
	const full = (await call("/application/configs/custom/appconfig-browser-config/document/full", "PUT", { scope })).body.documents;
	expect(full.find((item: { documentId: string }) => item.documentId === documentId).content).toEqual({ home: "datasets" });
	const other = (await call("/application/configs/custom/appconfig-browser-config/document/load", "PUT", { documentId, scope: { type: "organization", organization: "other" } })).body;
	expect(other.content).toBeUndefined();
	expect((await call("/application/configs/custom/appconfig-browser-config/import-marketplace-payload", "PUT", { scope, documentId, payload: { home: "marketplace" } })).body.history.version).toBe(3);
	expect((await call(`/application/configs/custom/appconfig-browser-config/document/${documentId}`, "GET")).body.content).toEqual({ home: "marketplace" });
	expect((await call("/application/configs/custom/appconfig-browser-config/reset", "PUT", { scope, documentId })).body.history.version).toBe(4);
	expect((await call(`/application/configs/custom/appconfig-browser-config/document/${documentId}`, "GET")).body.content).toEqual({});
	expect((await call(`/application/configs/custom/appconfig-browser-config/document/${documentId}/3`, "GET")).body.content).toEqual({ home: "marketplace" });
});

test("browser schema and scope read their persisted definitions and validate input", async () => {
	const name = "appconfig-browser-config";
	await kvSet("app-config-types", name, { scope: "ORGANIZATION", schema: { type: "object", properties: { tabs: { type: "array" } } } });
	expect((await call("/application/configs/custom/appconfig-browser-config/type/schema", "GET")).body.properties.tabs).toEqual({ type: "array" });
	expect((await call("/application/configs/custom/appconfig-browser-config/type/schema/scope", "GET")).body).toBe("ORGANIZATION");
	expect((await call("/application/configs/custom/appconfig-browser-config/validate", "PUT", { writePayload: { content: { tabs: [] } } })).body.valid).toBe(true);
	expect((await call("/application/configs/custom/appconfig-browser-config/validate", "PUT", { writePayload: { content: { tabs: {} } } })).body.valid).toBe(false);
	expect((await call("/application/configs/custom/appconfig-browser-config/validate-content", "PUT", { tabs: [] })).body.valid).toBe(true);
	expect((await call("/application/configs/custom/appconfig-browser-config/validate-content", "PUT", { tabs: {} })).body.errors).toContain("tabs must be an array");
	expect((await call("/application/configs/custom/appconfig-browser-config/validate-content", "PUT", { tabs: [] })).body.errors).toEqual([]);
	await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		expect((await call("/application/configs/custom/appconfig-browser-config/write", "PUT", { scope, intent: { updateDocument: "denied" }, writePayload: { content: {} } })).status).toBe(403);
	});
});
