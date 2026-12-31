import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { authConfig } from "../services/auth-config";

const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const response = await authConfig.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => data });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const write = (id: string, content: unknown, version?: number) => call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/write", {
	intent: { type: "createDocument", createDocument: id },
	writePayload: { content, metadata: { ifLatestVersion: version, message: "preset update" } },
});

test("auth presets configuration persists revisions, validates and resets", async () => {
	const id = `presets-${crypto.randomUUID()}`;
	const first = await (await write(id, { presets: [{ name: "oidc" }] })).json();
	expect(first.history.version).toBe(1);
	const second = await (await write(id, { presets: [{ name: "saml" }] }, 1)).json();
	expect(second.history.version).toBe(2);
	expect((await write(id, {}, 1)).status).toBe(409);
	expect((await (await call("GET", `/application/configs/custom/appconfig-enterprise-auth-presets-config/document/${id}`)).json()).content.presets[0].name).toBe("saml");
	expect((await (await call("GET", `/application/configs/custom/appconfig-enterprise-auth-presets-config/document/${id}/1`)).json()).content.presets[0].name).toBe("oidc");
	expect((await call("GET", `/application/configs/custom/appconfig-enterprise-auth-presets-config/document/${id}/9`)).status).toBe(404);
	expect((await (await call("GET", `/application/configs/custom/appconfig-enterprise-auth-presets-config/document/${id}/history`)).json()).history.map((entry: any) => entry.history.version)).toEqual([2, 1]);
	expect((await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/document/load", { documentId: id })).json()).content.presets[0].name).toBe("saml");
	const page = await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/document/history", { documentId: id, pageSize: 1 })).json();
	expect(page.pagingToken).toBe("2");
	const next = await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/document/history", { documentId: id, startingAfterVersion: page.pagingToken })).json();
	expect(next.history.map((entry: any) => entry.history.version)).toEqual([1]);
	expect((await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/document", {})).json()).documents.some((entry: any) => entry.locator.documentId === id)).toBe(true);
	expect((await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/document/full", {})).json()).documents.some((entry: any) => entry.documentId === id && entry.content.presets[0].name === "saml")).toBe(true);
	const schema = await (await call("GET", "/application/configs/custom/appconfig-enterprise-auth-presets-config/type/schema")).json();
	expect(schema.properties.presets).toEqual({ type: "array", items: { type: "object" } });
	expect(await kvGet("auth-config-schema", "appconfig-enterprise-auth-presets-config")).toEqual(schema);
	for (const [presets, valid] of [["bad", false], [[{ name: "ok" }], true]] as const) {
		expect((await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/validate", { writePayload: { content: { presets } } })).json()).valid).toBe(valid);
	}
	expect((await write(id, { presets: "bad" })).status).toBe(400);
	expect((await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/validate-content", { presets: [{ name: "x" }] })).json()).valid).toBe(true);
	expect((await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/validate-content", { presets: [true] })).json()).errors[0].path).toBe("$.presets[0]");
	expect((await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/reset", { documentId: id })).json()).history.version).toBe(3);
	expect((await (await call("GET", `/application/configs/custom/appconfig-enterprise-auth-presets-config/document/${id}`)).json()).content).toEqual({});
	expect((await (await call("GET", `/application/configs/custom/appconfig-enterprise-auth-presets-config/document/${id}/1`)).json()).content.presets[0].name).toBe("oidc");
});

test("auth presets load and listing respect enrollment scopes", async () => {
	const scope = { type: "enrollment", enrollment: crypto.randomUUID() };
	const id = crypto.randomUUID();
	expect((await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/write", { scope, documentId: id, writePayload: { content: { presets: [{ name: "private" }] } } })).status).toBe(200);
	const scoped = await (await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/document/full", { scope })).json();
	expect(scoped.documents.map((entry: any) => entry.documentId)).toEqual([id]);
	expect((await call("PUT", "/application/configs/custom/appconfig-enterprise-auth-presets-config/document/load", { documentId: id })).status).toBe(404);
});
