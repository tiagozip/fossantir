import { expect, test } from "bun:test";
import { org } from "../lib/store";
import aiFde from "../services/ai-fde";
import { call } from "./conjure-call";

const paths: Record<string, string> = {
	"/document": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/document",
	"/document/full": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/document/full",
	"/document/history": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/document/history",
	"/document/load": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/document/load",
	"/write": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/write",
	"/reset": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/reset",
	"/import-marketplace-payload": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/import-marketplace-payload",
	"/type/schema": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/type/schema",
	"/type/schema/scope": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/type/schema/scope",
	"/validate": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/validate",
	"/validate-content": "/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/validate-content",
};
const scope = { type: "organization", organization: org.rid };
const request = (method: string, suffix: string, payload?: unknown) => call(aiFde, method, paths[suffix] ?? suffix, payload);

test("scoped titanium documents support revisions, listing, validation, import and reset", async () => {
	const documentId = `test-${crypto.randomUUID()}`;
	const doc = `/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/document/${documentId}`;
	const write = (content: unknown, version?: number) => request("PUT", "/write", {
		scope, intent: { updateDocument: documentId },
		writePayload: { content, metadata: version === undefined ? {} : { ifLatestVersion: version } },
	});
	const created = await write({ enabled: true, title: "first" });
	expect(created.status).toBe(200);
	expect((await created.json()).history.version).toBe(1);
	const updated = await write({ enabled: false, title: "second" }, 1);
	expect((await updated.json()).history.version).toBe(2);
	expect((await write({ title: "stale" }, 1)).status).toBe(409);
	const latest = await request("GET", doc);
	expect(latest.status).toBe(200);
	expect((await latest.json()).content).toEqual({ enabled: false, title: "second" });
	const old = await request("GET", `/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/document/${documentId}/1`);
	expect((await old.json()).content).toEqual({ enabled: true, title: "first" });
	const loaded = await request("PUT", "/document/load", { scope, documentId, version: 1 });
	expect((await loaded.json()).content.title).toBe("first");
	const getHistory = await request("GET", `/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config/document/${documentId}/history`);
	expect((await getHistory.json()).history.map((entry: { history: { version: number } }) => entry.history.version)).toEqual([2, 1]);
	const postHistory = await request("PUT", "/document/history", { scope, documentId, pageSize: 1 });
	expect((await postHistory.json()).history[0].history.version).toBe(2);
	const listed = await request("PUT", "/document", { scope });
	expect((await listed.json()).documents.some((entry: { locator: { documentId: string } }) => entry.locator.documentId === documentId)).toBe(true);
	const full = await request("PUT", "/document/full", { scope });
	expect((await full.json()).documents.find((entry: { documentId: string; content: { title: string } }) => entry.documentId === documentId).content.title).toBe("second");
	const schema = await request("GET", "/type/schema");
	expect((await schema.json()).properties.title.type).toBe("string");
	const scopeSchema = await request("GET", "/type/schema/scope");
	expect(await scopeSchema.json()).toBe("ORGANIZATION");
	const validation = await request("PUT", "/validate", { content: { title: "valid" } });
	expect((await validation.json()).valid).toBe(true);
	const invalid = await request("PUT", "/validate-content", { content: null });
	expect((await invalid.json()).valid).toBe(false);
	const imported = await request("PUT", "/import-marketplace-payload", { scope, documentId, payload: { title: "imported" } });
	expect(imported.status).toBe(200);
	expect((await (await request("GET", doc)).json()).content.title).toBe("imported");
	const reset = await request("PUT", "/reset", { scope, documentId });
	expect(reset.status).toBe(200);
	expect((await (await request("GET", doc)).json()).content).toEqual({});
});
