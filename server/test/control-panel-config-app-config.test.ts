import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { externalSystemConnectorControlPanel as service } from "../services/ai-fde-app-config";

const base = "/ai-fde/api/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config";
const operations = [
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/document",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/document/{documentId}",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/document/{documentId}/{version}",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/document/{documentId}/history",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/document/full",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/document/history",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/document/load",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/import-marketplace-payload",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/reset",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/type/schema",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/type/schema/scope",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/validate",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/validate-content",
	"/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config/write",
];
const called = new Set<string>();
const scope = { type: "namespace", namespace: `connector-${crypto.randomUUID()}` };
const documentId = "ri.appconfig..externalsystemconnector-controlpanel.config";
const call = async (method: string, path: string, body: unknown = {}) => {
	const operation = path.replace(/\?.*/, "").replace(/\/document\/ri\.[^/]+/, "/document/{documentId}").replace(/\/\d+$/, "/{version}");
	called.add(`/application/configs/custom/appconfig-externalsystemconnector-controlpanel-config${operation}`);
	const url = new URL(`${base}${path}`, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
	expect(response).toBeDefined();
	expect(response?.status).toBeLessThan(300);
	return response?.json();
};

const update = (content: unknown, version?: number) => ({
	scope,
	intent: { updateDocument: documentId },
	writePayload: { content, metadata: { message: "connector update", ...(version ? { ifLatestVersion: version } : {}) } },
});

test("control panel connector app config persists versions and serves every client operation", async () => {
	expect(await call("GET", "/type/schema/scope")).toBe("NAMESPACE");
	expect((await call("GET", "/type/schema")).type).toBe("object");
	expect((await call("PUT", "/validate", update({ endpoint: "https://one.test" }))).valid).toBe(true);
	expect((await call("PUT", "/validate-content", { content: [] })).valid).toBe(false);
	const first = await call("PUT", "/write", update({ endpoint: "https://one.test" }));
	const second = await call("PUT", "/write", update({ endpoint: "https://two.test" }, first.history.version));
	expect((await call("PUT", "/document", { scope })).documents[0].locator.documentId).toBe(documentId);
	expect((await call("PUT", "/document/full", { scope })).documents[0].content.endpoint).toBe("https://two.test");
	expect((await call("PUT", "/document/load", { scope, documentId })).content.endpoint).toBe("https://two.test");
	expect((await call("PUT", "/document/history", { scope, documentId })).history.map((entry: { history: { version: number } }) => entry.history.version)).toEqual([second.history.version, first.history.version]);
	expect((await call("GET", `/document/${documentId}`)).content.endpoint).toBe("https://two.test");
	expect((await call("GET", `/document/${documentId}/${first.history.version}`)).content.endpoint).toBe("https://one.test");
	expect((await call("GET", `/document/${documentId}/history`)).history).toHaveLength(2);
	const otherScope = { type: "namespace", namespace: `${scope.namespace}-other` };
	await call("PUT", "/write", { ...update({ endpoint: "https://other.test" }), scope: otherScope });
	const ambiguous = new URL(`${base}/document/${documentId}`, "http://localhost");
	const conflict = await service.handle({ req: new Request(ambiguous), url: ambiguous, path: ambiguous.pathname, method: "GET", body: async () => ({}) });
	expect(conflict?.status).toBe(409);
	expect((await call("PUT", "/document/load", { scope, documentId })).content.endpoint).toBe("https://two.test");
	await call("PUT", "/reset", { scope: otherScope, documentId });
	const importedId = `${documentId}.imported`;
	await call("PUT", "/import-marketplace-payload", { scope, documentId: importedId, payload: { content: { connector: "marketplace" } } });
	expect((await call("PUT", "/document/load", { scope, documentId: importedId })).content.connector).toBe("marketplace");
	await call("PUT", "/reset", { scope, documentId: importedId });
	expect((await call("PUT", "/document/load", { scope, documentId: importedId })).content).toBeUndefined();
	const persisted = await kvGet<Record<string, unknown[]>>("app-config", "documents");
	expect(persisted?.[`appconfig-externalsystemconnector-controlpanel-config|namespace:${scope.namespace}|${documentId}`]).toHaveLength(2);
	await call("PUT", "/reset", { scope, documentId });
	expect([...called].sort()).toEqual(operations.slice().sort());
});
