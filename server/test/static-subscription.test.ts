import { expect, test } from "bun:test";
import service from "../services/static-subscription";

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith("/ai-fde/api/") ? "" : "/ai-fde/api"}${path}`);
	const res = await service.handle({ req: new Request(url, { method }), method, path: url.pathname, url, body: async () => value });
	if (!res) throw new Error(`Unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("static subscriptions create, edit, batch load, and isolate namespaces", async () => {
	const namespaceRid = crypto.randomUUID();
	const created = await call("PUT", "/static-subscription/create", { namespaceRid, name: "Input feed", configuration: { interval: 5 } });
	expect(created.feedId).toBeString();
	const loaded = await call("GET", `/static-subscriptions/${created.feedId}?namespaceRid=${namespaceRid}`);
	expect(loaded).toEqual(created);
	const edited = await call("PUT", "/static-subscription/edit", { namespaceRid, feedId: created.feedId, configuration: { interval: 10 } });
	expect(edited.name).toBe("Input feed");
	expect(edited.configuration.interval).toBe(10);
	const batch = await call("PUT", `/static-subscriptions/loadMany?namespaceRid=${namespaceRid}`, [created.feedId, "missing"]);
	expect(batch).toEqual({ [created.feedId]: edited });
	expect((await call("GET", `/ai-fde/api/static-subscriptions?namespaceRid=${namespaceRid}`)).subscriptions).toEqual([edited]);
	expect((await call("GET", "/static-subscriptions?namespaceRid=other")).subscriptions).toEqual([]);
	expect((await call("GET", `/static-subscriptions/${created.feedId}?namespaceRid=${namespaceRid}`)).configuration.interval).toBe(10);
});
