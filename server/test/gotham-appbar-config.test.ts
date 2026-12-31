import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { org } from "../lib/store";
import service from "../services/gotham-appbar-config";

const scope = { type: "organization", organization: org.rid };
const call = async (method: string, path: string, body: unknown = {}) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const result = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
	if (!result) throw new Error(`unhandled ${method} ${path}`);
	expect(result.status).toBe(200);
	return result.json();
};

const write = (documentId: string, content: unknown, version?: number) => call("PUT", "/application/configs/custom/gotham-appbar-config/write", {
	scope,
	intent: version ? { type: "updateDocument", updateDocument: documentId } : { type: "createDocument", createDocument: documentId },
	writePayload: { content, metadata: version ? { ifLatestVersion: version } : {} },
});

test("app bar documents share persisted revisions across all views", async () => {
	const doc = `test-${crypto.randomUUID()}`;
	expect((await write(doc, { title: "one" })).history.version).toBe(1);
	expect((await write(doc, { title: "two" }, 1)).history.version).toBe(2);
	expect((await call("PUT", "/application/configs/custom/gotham-appbar-config/document/load", { scope, documentId: doc })).content.title).toBe("two");
	expect((await call("GET", `/application/configs/custom/gotham-appbar-config/document/${doc}`)).content.title).toBe("two");
	expect((await call("GET", `/application/configs/custom/gotham-appbar-config/document/${doc}/1`)).content.title).toBe("one");
	expect((await call("GET", `/application/configs/custom/gotham-appbar-config/document/${doc}/history?pageSize=1`)).history[0].history.version).toBe(2);
	expect((await call("PUT", "/application/configs/custom/gotham-appbar-config/document/history", { scope, documentId: doc, startingAfterVersion: 2 })).history[0].history.version).toBe(1);
	expect((await call("PUT", "/application/configs/custom/gotham-appbar-config/document", { scope })).documents.some((x: { locator: { documentId: string } }) => x.locator.documentId === doc)).toBe(true);
	expect((await call("PUT", "/application/configs/custom/gotham-appbar-config/document/full", { scope })).documents.find((x: { documentId: string }) => x.documentId === doc).content.title).toBe("two");
	expect((await call("PUT", "/application/configs/custom/gotham-appbar-config/import-marketplace-payload", { scope, documentId: doc, payload: { content: { title: "imported" } } })).history.version).toBe(3);
	expect((await call("GET", `/application/configs/custom/gotham-appbar-config/document/${doc}`)).content.title).toBe("imported");
	expect((await call("PUT", "/application/configs/custom/gotham-appbar-config/reset", { scope, documentId: doc })).history.version).toBe(4);
	expect((await call("PUT", "/application/configs/custom/gotham-appbar-config/document/load", { scope, documentId: doc })).content).toEqual({});
	const stored = await kvGet<Record<string, { content: unknown; version: number }[]>>("app-config", "documents");
	expect(stored?.[`gotham-appbar-config|organization:${org.rid}|${doc}`][0]).toMatchObject({ version: 4, content: {} });
});

test("validation depends on content and schemas read persisted definitions", async () => {
	for (const path of ["/application/configs/custom/gotham-appbar-config/validate", "/application/configs/custom/gotham-appbar-config/validate-content"]) {
		expect((await call("PUT", path, { content: { title: "ok" } })).errors).toEqual([]);
		expect((await call("PUT", path, { content: "bad" })).errors).toHaveLength(1);
	}
	const original = await kvGet("app-config-schema", "gotham-appbar-config");
	try {
		for (const [scope, type] of [["ORGANIZATION", "string"], ["NAMESPACE", "number"]]) {
			const schema = { type: "object", properties: { title: { type } } };
			await kvSet("app-config-schema", "gotham-appbar-config", { scope, schema });
			expect(await call("GET", "/application/configs/custom/gotham-appbar-config/type/schema/scope")).toBe(scope);
			expect(await call("GET", "/application/configs/custom/gotham-appbar-config/type/schema")).toEqual(schema);
		}
	} finally {
		if (original) await kvSet("app-config-schema", "gotham-appbar-config", original);
		else await pg`delete from kv where namespace = ${"app-config-schema"} and key = ${"gotham-appbar-config"}`;
	}
});
