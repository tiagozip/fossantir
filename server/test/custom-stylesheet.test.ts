import { expect, test } from "bun:test";
import { customStylesheet } from "../services/custom-stylesheet";

const base = "/ai-fde/api/customStylesheet";
const call = async (method: string, path = base, value: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await customStylesheet.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => value });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("stylesheets are scoped, updated, loaded and deleted", async () => {
	const namespace = `namespace-${crypto.randomUUID()}`;
	const created = await (await call("POST", base, { parentNamespaceRid: namespace, name: "Theme", content: "body { color: red }", organizationMarkingIds: [] })).json();
	expect(created.rid).toStartWith("ri.slate.main.stylesheet.");
	expect(created.metadata.version).toBe(1);
	const listed = await (await call("GET", `/ai-fde/api/customStylesheet/${namespace}`)).json();
	expect(listed.map((sheet: { rid: string }) => sheet.rid)).toEqual([created.rid]);
	expect(await (await call("GET", "/ai-fde/api/customStylesheet/other")).json()).toEqual([]);
	const updated = await (await call("POST", `/ai-fde/api/customStylesheet/${created.rid}`, { name: "New", content: "body { color: blue }", organizationMarkingIds: [] })).json();
	expect(updated.metadata.version).toBe(2);
	expect((await (await call("GET", `/ai-fde/api/customStylesheet/load/${created.rid}`)).json()).content).toBe("body { color: blue }");
	expect((await call("DELETE", `/ai-fde/api/customStylesheet/${created.rid}`)).status).toBe(204);
	expect(await (await call("GET", `/ai-fde/api/customStylesheet/${namespace}`)).json()).toEqual([]);
	expect((await call("GET", `/ai-fde/api/customStylesheet/load/${created.rid}`)).status).toBe(404);
});
