import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { authConfig } from "../services/auth-config";

const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const response = await authConfig.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => data });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const write = (id: string, content: unknown, version?: number) => call("PUT", "/application/configs/custom/appconfig-authrules-config/write", {
	intent: { type: "updateDocument", updateDocument: id },
	writePayload: { content, metadata: { ifLatestVersion: version } },
});

test("auth chooser configuration versions, validates, lists and resets", async () => {
	const id = `rules-${crypto.randomUUID()}`;
	const first = await (await write(id, { rules: [{ type: "alwaysMatch" }] })).json();
	expect(first.history.version).toBe(1);
	const second = await (await write(id, { rules: [{ type: "neverMatch" }] }, 1)).json();
	expect(second.history.version).toBe(2);
	expect((await write(id, {}, 1)).status).toBe(409);
	expect((await (await call("GET", `/application/configs/custom/appconfig-authrules-config/document/${id}`)).json()).content.rules[0].type).toBe("neverMatch");
	expect((await (await call("GET", `/application/configs/custom/appconfig-authrules-config/document/${id}/1`)).json()).content.rules[0].type).toBe("alwaysMatch");
	const page = await (await call("GET", `/application/configs/custom/appconfig-authrules-config/document/${id}/history?pageSize=1`)).json();
	expect(page.history[0].history.version).toBe(2);
	expect(page.pagingToken).toBe("2");
	const next = await (await call("GET", `/application/configs/custom/appconfig-authrules-config/document/${id}/history?startingAfterVersion=${page.pagingToken}`)).json();
	expect(next.history.map((entry: any) => entry.history.version)).toEqual([1]);
	expect((await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/document/load", { documentId: id, version: 1 })).json()).content.rules[0].type).toBe("alwaysMatch");
	expect((await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/document/history", { documentId: id })).json()).history.map((entry: any) => entry.history.version)).toEqual([2, 1]);
	expect((await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/document", {})).json()).documents.some((entry: any) => entry.locator.documentId === id)).toBe(true);
	expect((await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/document/full", {})).json()).documents.some((entry: any) => entry.documentId === id && entry.content.rules[0].type === "neverMatch")).toBe(true);
	const schema = await (await call("GET", "/application/configs/custom/appconfig-authrules-config/type/schema")).json();
	expect(schema.properties.rules).toEqual({ type: "array", items: { type: "object" } });
	expect(await kvGet("auth-config-schema", "appconfig-authrules-config")).toEqual(schema);
	expect(await (await call("GET", "/application/configs/custom/appconfig-authrules-config/type/schema/scope")).json()).toBe("ENROLLMENT");
	for (const [rules, valid] of [["bad", false], [[{ type: "alwaysMatch" }], true]] as const) {
		expect((await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/validate", { writePayload: { content: { rules } } })).json()).valid).toBe(valid);
	}
	expect((await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/validate-content", { rules: [{}] })).json()).valid).toBe(true);
	expect((await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/validate-content", { rules: [2] })).json()).errors[0].path).toBe("$.rules[0]");
	expect((await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/reset", { documentId: id })).json()).history.version).toBe(3);
	expect((await (await call("GET", `/application/configs/custom/appconfig-authrules-config/document/${id}`)).json()).content).toEqual({});
	expect((await (await call("GET", `/application/configs/custom/appconfig-authrules-config/document/${id}/1`)).json()).content.rules[0].type).toBe("alwaysMatch");
});

 test("auth chooser listings isolate enrollment scopes", async () => {
	const scope = { type: "enrollment", enrollment: crypto.randomUUID() };
	const id = crypto.randomUUID();
	expect((await call("PUT", "/application/configs/custom/appconfig-authrules-config/write", { scope, documentId: id, writePayload: { content: { rules: [] } } })).status).toBe(200);
	const scoped = await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/document/full", { scope })).json();
	expect(scoped.documents.map((entry: any) => entry.documentId)).toEqual([id]);
	const other = await (await call("PUT", "/application/configs/custom/appconfig-authrules-config/document/full", {})).json();
	expect(other.documents.some((entry: any) => entry.documentId === id)).toBe(false);
});
