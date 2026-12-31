import { expect, test } from "bun:test";
import { kvGet } from "../db";
import aiFde from "../services/ai-fde";

const paths = {
	list: "/application/configs/custom/appconfig-chat-bridge-config/document",
	latest: "/application/configs/custom/appconfig-chat-bridge-config/document/{documentId}",
	version: "/application/configs/custom/appconfig-chat-bridge-config/document/{documentId}/{version}",
	legacyHistory: "/application/configs/custom/appconfig-chat-bridge-config/document/{documentId}/history",
	full: "/application/configs/custom/appconfig-chat-bridge-config/document/full",
	history: "/application/configs/custom/appconfig-chat-bridge-config/document/history",
	load: "/application/configs/custom/appconfig-chat-bridge-config/document/load",
	import: "/application/configs/custom/appconfig-chat-bridge-config/import-marketplace-payload",
	reset: "/application/configs/custom/appconfig-chat-bridge-config/reset",
	schema: "/application/configs/custom/appconfig-chat-bridge-config/type/schema",
	scope: "/application/configs/custom/appconfig-chat-bridge-config/type/schema/scope",
	validate: "/application/configs/custom/appconfig-chat-bridge-config/validate",
	validateContent: "/application/configs/custom/appconfig-chat-bridge-config/validate-content",
	write: "/application/configs/custom/appconfig-chat-bridge-config/write",
};

const call = async (path: string, method: string, payload: unknown = {}, status = 200) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const response = await aiFde.handle({
		url, path: url.pathname, method,
		req: new Request(url, { method }), body: async () => payload,
	});
	expect(response?.status).toBe(status);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response.json();
};

test("chat bridge config versions, imports and pages documents backed by postgres", async () => {
	const scope = { type: "namespace", namespace: `bridge-${crypto.randomUUID()}` };
	const documentId = `ri.appconfig..chat-bridge-${crypto.randomUUID()}`;
	const otherId = `ri.appconfig..chat-bridge-other-${crypto.randomUUID()}`;
	const target = { documentId, scope };
	const content = { homeserver: "https://chat.local", enabled: true };
	const changed = { homeserver: "https://relay.local", enabled: false };
	const latest = paths.latest.replace("{documentId}", documentId);
	const version = paths.version.replace("{documentId}", documentId).replace("{version}", "1");
	const legacyHistory = paths.legacyHistory.replace("{documentId}", documentId);
	const write = (id: string, value: unknown, expected?: number) => call(paths.write, "PUT", {
		scope, intent: { type: "updateDocument", updateDocument: id },
		writePayload: { content: value, metadata: { message: "bridge edit", ifLatestVersion: expected } },
	});

	expect((await call(paths.schema, "GET")).type).toBe("object");
	expect(await call(paths.scope, "GET")).toBe("NAMESPACE");
	expect((await kvGet("app-config-types", "appconfig-chat-bridge-config"))).toMatchObject({ scope: "NAMESPACE" });
	expect((await write(documentId, content)).history.version).toBe(1);
	expect((await write(documentId, changed, 1)).history.version).toBe(2);
	expect((await write(otherId, { homeserver: "https://second.local", enabled: true })).history.version).toBe(1);
	expect((await call(latest, "GET")).content).toEqual(changed);
	expect((await call(version, "GET")).content).toEqual(content);
	expect((await call(paths.load, "PUT", { ...target, version: 1 })).content).toEqual(content);
	expect((await call(paths.load, "PUT", { ...target, scope: { type: "namespace", namespace: "unrelated" } })).content).toBeUndefined();

	const listed = await call(`${paths.list}?pageSize=1`, "PUT", { scope });
	expect(listed.documents).toHaveLength(1);
	expect(listed.pagingToken).toBeDefined();
	const next = await call(`${paths.list}?pageSize=1&pagingToken=${listed.pagingToken}`, "PUT", { scope });
	expect(next.documents[0].locator.documentId).not.toBe(listed.documents[0].locator.documentId);
	const full = await call(paths.full, "PUT", { scope });
	expect(full.documents.find((item: { documentId: string }) => item.documentId === documentId).content).toEqual(changed);
	expect(full.documents.find((item: { documentId: string }) => item.documentId === otherId).content.homeserver).toBe("https://second.local");

	const firstPage = await call(paths.history, "PUT", { ...target, pageSize: 1 });
	expect(firstPage.history[0].history).toMatchObject({ version: 2, message: "bridge edit" });
	expect((await call(paths.history, "PUT", { ...target, startingAfterVersion: firstPage.pagingToken })).history[0].history.version).toBe(1);
	const legacy = await call(`${legacyHistory}?pageSize=1`, "GET");
	expect(legacy.history[0].history.version).toBe(2);
	expect((await call(`${legacyHistory}?startingAfterVersion=${legacy.pagingToken}`, "GET")).history[0].history.version).toBe(1);

	expect(await call(paths.validate, "PUT", { writePayload: { content } })).toEqual({ valid: true, errors: [] });
	expect((await call(paths.validate, "PUT", { content: null })).valid).toBe(false);
	expect(await call(paths.validateContent, "PUT", content)).toEqual({ valid: true, errors: [] });
	expect((await call(paths.validateContent, "PUT", { content: ["not a config"] })).valid).toBe(false);
	expect((await call(paths.import, "PUT", { ...target, content, metadata: { message: "from marketplace" } })).history.version).toBe(3);
	expect((await call(paths.load, "PUT", target)).content).toEqual(content);
	expect((await call(paths.reset, "PUT", target)).history.version).toBe(4);
	expect((await call(latest, "GET")).content).toEqual({});
	expect((await call(version, "GET")).content).toEqual(content);
	expect((await call(paths.load, "PUT", { documentId: otherId, scope })).content.homeserver).toBe("https://second.local");
	const stored = await kvGet<Record<string, { version: number; content: unknown }[]>>("app-config", "documents");
	expect(stored?.[`appconfig-chat-bridge-config|namespace:${scope.namespace}|${documentId}`].map((revision) => revision.version)).toEqual([4, 3, 2, 1]);
	expect((await call(paths.write, "PUT", {
		scope, intent: { updateDocument: documentId },
		writePayload: { content, metadata: { ifLatestVersion: 1 } },
	}, 409)).errorName).toBe("ApplicationConfig:VersionMismatch");
});
