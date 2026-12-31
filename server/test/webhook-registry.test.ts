import { expect, test } from "bun:test";
import service from "../services/webhook-registry";

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	return (await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	})) as Response;
};

const base = "/webhooks/api/registry/v0";

test("a registry webhook gains versions, metadata and an api name", async () => {
	const created = await (await call("POST", base, { name: "notify", url: "https://example.com" })).json();
	const rid = created.rid;
	expect(created.version).toBe(1);

	const second = await (await call("POST", `${base}/${rid}`, { url: "https://example.com/v2" })).json();
	expect(second.version).toBe(2);
	expect((await (await call("GET", `${base}/${rid}/version/1`)).json()).definition.url).toBe("https://example.com");
	expect((await (await call("GET", `${base}/${rid}/latest`)).json()).version).toBe(2);

	expect((await call("POST", `${base}/${rid}/api-name`, "notify_hook")).status).toBe(204);
	expect((await call("POST", `${base}/${rid}/metadata`, { name: "renamed" })).status).toBe(204);
	const bulk = await (await call("POST", `${base}/bulk`, [rid, "none"])).json();
	expect(Object.keys(bulk.webhooks)).toEqual([rid]);
	expect(bulk.webhooks[rid].at(-1).apiName).toBe("notify_hook");

	const copy = await (await call("POST", `${base}/${rid}/version/1/duplicate`)).json();
	expect(copy.rid).not.toBe(rid);

	expect((await call("PUT", `${base}/webhooks/${rid}/functions/publish`)).status).toBe(200);
	expect((await call("DELETE", `${base}/${rid}`)).status).toBe(204);
	expect((await call("GET", `${base}/${rid}/latest`)).status).toBe(404);
});

test("lookups for unknown webhooks are 404 and static lists are empty", async () => {
	expect((await call("POST", `${base}/ri.webhooks.main.webhook.none`)).status).toBe(404);
	expect(await (await call("GET", `${base}/plugins/magritte`)).json()).toEqual([]);
});
