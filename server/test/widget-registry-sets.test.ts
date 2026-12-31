import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";
import service from "../services/widget-registry-sets";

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

const base = "/widget-registry/api/widget-sets";

test("a widget set gets releases and widgets that can be looked up and deleted", async () => {
	const set = await (await call("POST", base, { name: "charts" })).json();
	expect((await (await call("GET", `${base}/${set.rid}`)).json()).name).toBe("charts");
	expect((await call("PUT", `${base}/${set.rid}/api-access`, { enabled: true })).status).toBe(204);

	const release = await (await call("POST", `${base}/${set.rid}/releases`, { version: "1.0.0" })).json();
	expect(release.version).toBe("1.0.0");
	expect((await (await call("GET", `${base}/${set.rid}/releases/1.0.0`)).json()).version).toBe("1.0.0");
	expect((await (await call("GET", `${base}/${set.rid}/releases`)).json()).releases).toHaveLength(1);

	const widget = await (await call("POST", `${base}/${set.rid}/widgets`, { id: "bar" })).json();
	expect((await (await call("GET", `${base}/${set.rid}/widgets/id/bar`)).json()).rid).toBe(widget.rid);
	expect((await (await call("GET", `${base}/parent/${widget.rid}`)).json()).rid).toBe(set.rid);
	const bulk = await (await call("PUT", `${base}/widgets/bulk`, { widgetRids: [widget.rid] })).json();
	expect(bulk.widgets).toHaveLength(1);

	expect((await call("DELETE", `${base}/${set.rid}/widgets/${widget.rid}`)).status).toBe(204);
	expect((await call("DELETE", `${base}/${set.rid}/releases/1.0.0`)).status).toBe(204);
	expect((await call("GET", `${base}/${set.rid}/releases/1.0.0`)).status).toBe(404);
});

test("unknown widget sets are not found", async () => {
	expect((await call("GET", `${base}/ri.widget-registry.main.widget-set.none`)).status).toBe(404);
});

test("a new widget set is listed in the custom widgets splash table", async () => {
	const set = await (await call("POST", base, { name: "splash widgets", parentRid: "ri.compass.main.folder.proj-demo" })).json();
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = (await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: {},
			requests: [
				{
					hash: "f21b31258a547176d4f05976ef1dddc3642dc7f45627dfcb9617529a520da7a2",
					name: "SplashTableQuery",
					variables: { resourceTypes: ["WIDGET_SET"] },
				},
			],
		}),
	})) as Response;
	const { data } = JSON.parse((await response.text()).trim().slice(5));
	const recent = data.recents.find((item: { recent: { rid: string } }) => item.recent.rid === set.rid);
	expect(recent.recent.name).toBe("splash widgets");
	expect(recent.recent.openUrl).toBe(`/workspace/custom-widgets/widget-set/${set.rid}`);
	expect(data.recents.every((item: { recent: { rid: string } }) => item.recent.rid.includes("widget-set"))).toBe(true);
});
