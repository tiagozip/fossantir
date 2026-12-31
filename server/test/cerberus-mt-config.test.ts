import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";

const paths = {
	list: "/application/configs/custom/appconfig-cerberus-mt-config/document",
	latest: "/application/configs/custom/appconfig-cerberus-mt-config/document/{documentId}",
	version: "/application/configs/custom/appconfig-cerberus-mt-config/document/{documentId}/{version}",
	legacyHistory: "/application/configs/custom/appconfig-cerberus-mt-config/document/{documentId}/history",
	full: "/application/configs/custom/appconfig-cerberus-mt-config/document/full",
	history: "/application/configs/custom/appconfig-cerberus-mt-config/document/history",
	load: "/application/configs/custom/appconfig-cerberus-mt-config/document/load",
	import: "/application/configs/custom/appconfig-cerberus-mt-config/import-marketplace-payload",
	reset: "/application/configs/custom/appconfig-cerberus-mt-config/reset",
	schema: "/application/configs/custom/appconfig-cerberus-mt-config/type/schema",
	scope: "/application/configs/custom/appconfig-cerberus-mt-config/type/schema/scope",
	validate: "/application/configs/custom/appconfig-cerberus-mt-config/validate",
	validateContent: "/application/configs/custom/appconfig-cerberus-mt-config/validate-content",
	write: "/application/configs/custom/appconfig-cerberus-mt-config/write",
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

test("cerberus config persists and isolates revisions across all fourteen operations", async () => {
	const documentId = `ri.appconfig..cerberus-${crypto.randomUUID()}`;
	const scope = { type: "namespace", namespace: `cerberus-${crypto.randomUUID()}` };
	const target = { documentId, scope };
	const latest = paths.latest.replace("{documentId}", documentId);
	const version = paths.version.replace("{documentId}", documentId).replace("{version}", "1");
	const legacyHistory = paths.legacyHistory.replace("{documentId}", documentId);
	const content = { templateSheetIds: ["sheet-a"], featureFlags: ["tour"] };
	const secondContent = { templateSheetIds: ["sheet-b"], featureFlags: [] };
	const write = (value: unknown, expected?: number) => call(paths.write, "PUT", {
		scope, intent: { type: "updateDocument", updateDocument: documentId },
		writePayload: { content: value, metadata: { message: "saved", ifLatestVersion: expected } },
	});

	const schema = await call(paths.schema, "GET");
	expect(schema.properties.templateSheetIds.type).toBe("array");
	expect(await call(paths.scope, "GET")).toBe("NAMESPACE");
	expect(await kvGet("app-config-types", "appconfig-cerberus-mt-config")).toMatchObject({ scope: "NAMESPACE", schema });
	expect((await write(content)).history.version).toBe(1);
	expect((await write(secondContent, 1)).history.version).toBe(2);
	expect((await call(latest, "GET")).content).toEqual(secondContent);
	expect((await call(version, "GET")).content).toEqual(content);
	expect((await call(paths.load, "PUT", { ...target, version: 1 })).content).toEqual(content);
	const isolated = await call(paths.load, "PUT", { ...target, scope: { type: "namespace", namespace: "other" } });
	expect(isolated.content).toBeUndefined();

	const listed = await call(`${paths.list}?pageSize=1`, "PUT", { scope });
	expect(listed.documents).toHaveLength(1);
	expect(listed.pagingToken).toBe("1");
	const next = await call(`${paths.list}?pageSize=1&pagingToken=${listed.pagingToken}`, "PUT", { scope });
	expect(next.documents[0].locator).toMatchObject({ documentId, version: 2 });
	const full = await call(paths.full, "PUT", { scope });
	expect(full.documents.find((entry: { documentId: string }) => entry.documentId === documentId)).toMatchObject({ content: secondContent, metadata: { locator: { version: 2 } } });

	const history = await call(paths.history, "PUT", { ...target, pageSize: 1 });
	expect(history.history[0].history).toMatchObject({ version: 2, message: "saved" });
	expect(history.pagingToken).toBe("2");
	expect((await call(paths.history, "PUT", { ...target, startingAfterVersion: history.pagingToken })).history.map((entry: { history: { version: number } }) => entry.history.version)).toEqual([1]);
	const legacy = await call(`${legacyHistory}?pageSize=1`, "GET");
	expect(legacy.history[0].history.version).toBe(2);
	expect((await call(`${legacyHistory}?startingAfterVersion=${legacy.pagingToken}`, "GET")).history[0].history.version).toBe(1);

	expect(await call(paths.validate, "PUT", { writePayload: { content } })).toEqual({ valid: true, errors: [] });
	expect((await call(paths.validate, "PUT", { writePayload: { content: { templateSheetIds: "bad" } } })).valid).toBe(false);
	expect(await call(paths.validateContent, "PUT", content)).toEqual({ valid: true, errors: [] });
	expect((await call(paths.validateContent, "PUT", { content: [] })).valid).toBe(false);
	expect((await call(paths.import, "PUT", { ...target, content, metadata: { message: "marketplace" } })).history.version).toBe(3);
	expect((await call(paths.load, "PUT", target)).content).toEqual(content);
	expect((await call(paths.reset, "PUT", target)).history.version).toBe(4);
	expect((await call(latest, "GET")).content).toEqual({});
	expect((await call(version, "GET")).content).toEqual(content);
	const persisted = await kvGet<Record<string, { version: number; content: unknown }[]>>("app-config", "documents");
	expect(persisted?.[`appconfig-cerberus-mt-config|namespace:${scope.namespace}|${documentId}`].map((revision) => revision.version)).toEqual([4, 3, 2, 1]);

	const update = { scope, intent: { updateDocument: documentId }, writePayload: { content, metadata: { ifLatestVersion: 4 } } };
	await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		await call(paths.write, "PUT", update, 403);
		await call(paths.reset, "PUT", target, 403);
	});
	const concurrent = await Promise.all([call(paths.write, "PUT", update), call(paths.write, "PUT", update, 409)]);
	expect(concurrent[0].history.version).toBe(5);
	expect(concurrent[1].errorName).toBe("ApplicationConfig:VersionMismatch");
});
