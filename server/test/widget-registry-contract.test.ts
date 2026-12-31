import { expect, test } from "bun:test";
import service from "../services/widget-registry-sets";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/widget-registry/api${path}`);
	const response = await service.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`${method} ${path} unhandled`);
	return response;
};
const read = async (method: string, path: string, input?: unknown) => (await call(method, path, input)).json();

test("widget sets resolve and delete selected widgets and releases", async () => {
	const set = await read("POST", "/widget-sets", { name: "contract" });
	expect((await call("PUT", `/widget-sets/${set.rid}/api-access`, { enabled: true })).status).toBe(204);
	expect((await read("GET", `/widget-sets/${set.rid}`)).apiAccess).toEqual({ enabled: true });
	const widget = await read("POST", `/widget-sets/${set.rid}/widgets`, { id: "chart" });
	const other = await read("POST", `/widget-sets/${set.rid}/widgets`, { id: "table" });
	await read("POST", `/widget-sets/${set.rid}/releases`, { version: "1", widgetRids: [widget.rid] });
	await read("POST", `/widget-sets/${set.rid}/releases`, { version: "2", widgetRids: [other.rid] });
	expect((await read("GET", `/widget-sets/${set.rid}/widgets`)).widgets.map((item: { id: string }) => item.id)).toEqual(["chart", "table"]);
	expect((await read("GET", `/widget-sets/${set.rid}/widgets/${widget.rid}`)).id).toBe("chart");
	expect((await read("GET", `/widget-sets/${set.rid}/widgets/id/chart`)).rid).toBe(widget.rid);
	expect((await read("GET", `/widget-sets/parent/${widget.rid}`)).rid).toBe(set.rid);
	expect((await read("GET", `/widget-sets/${set.rid}/releases/1`)).version).toBe("1");
	expect((await read("GET", `/widget-sets/${set.rid}/widgets/${widget.rid}/releases`)).releases.map((item: { version: string }) => item.version)).toEqual(["1"]);
	expect((await read("GET", `/widget-sets/${set.rid}/widgets/${widget.rid}/releases/1`)).widgetRid).toBe(widget.rid);
	expect((await read("PUT", "/widget-sets/parent/bulk", { widgetRids: [widget.rid, "absent"] })).widgetSets[widget.rid].rid).toBe(set.rid);
	expect((await read("PUT", "/widget-sets/releases/bulk", { releases: [{ widgetSetRid: set.rid, widgetSetVersion: "2" }] })).releases.map((item: { version: string }) => item.version)).toEqual(["2"]);
	expect((await read("PUT", "/widget-sets/widgets/bulk", { widgetRids: [other.rid, "absent"] })).widgets.map((item: { rid: string }) => item.rid)).toEqual([other.rid]);
	expect((await read("PUT", "/widget-sets/widgets/id/bulk", { widgetIds: ["chart", "absent"] })).widgets.map((item: { rid: string }) => item.rid)).toContain(widget.rid);
	expect((await read("PUT", "/widget-sets/widgets/releases/bulk", { requests: [{ widgetRid: widget.rid, widgetSetVersion: "1" }] })).releases.map((item: { version: string }) => item.version)).toEqual(["1"]);
	expect((await call("PUT", `/widget-sets/${set.rid}/releases/bulk-delete`, { versions: ["1"] })).status).toBe(204);
	expect((await read("GET", `/widget-sets/${set.rid}/widgets/${widget.rid}/releases`)).releases).toEqual([]);
	expect((await call("DELETE", `/widget-sets/${set.rid}/releases/2`)).status).toBe(204);
	expect((await call("GET", `/widget-sets/${set.rid}/releases/2`)).status).toBe(404);
	expect((await call("DELETE", `/widget-sets/${set.rid}/widgets/${other.rid}`)).status).toBe(204);
	expect((await call("GET", `/widget-sets/${set.rid}/widgets/${other.rid}`)).status).toBe(404);
});
