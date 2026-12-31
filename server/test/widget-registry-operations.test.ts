import { expect, test } from "bun:test";
import service from "../services/widget-registry-sets";

const base = "/widget-registry/api/widget-sets";
const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await service.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`${method} ${path} unhandled`);
	return response;
};
const read = async (method: string, path: string, input?: unknown) => (await call(method, path, input)).json();

test("widget registry resolves releases widgets and parent sets and deletes selected versions", async () => {
	const set = await read("POST", "", { name: "widgets" });
	expect((await read("PUT", `/${set.rid}`, { name: "renamed" })).name).toBe("renamed");
	expect((await call("PUT", `/${set.rid}/api-access`, { enabled: true })).status).toBe(204);
	expect((await read("GET", `/${set.rid}`)).apiAccess).toEqual({ enabled: true });
	const widget = await read("POST", `/${set.rid}/widgets`, { id: "chart" });
	const other = await read("POST", `/${set.rid}/widgets`, { id: "table" });
	await read("POST", `/${set.rid}/releases`, { version: "1", widgetRids: [widget.rid] });
	await read("POST", `/${set.rid}/releases`, { version: "2", widgetRids: [other.rid] });
	expect((await read("GET", `/${set.rid}/widgets`)).widgets.map((item: {id: string}) => item.id)).toEqual(["chart", "table"]);
	expect((await read("GET", `/${set.rid}/widgets/${widget.rid}`)).id).toBe("chart");
	expect((await read("GET", `/${set.rid}/widgets/id/chart`)).rid).toBe(widget.rid);
	expect((await read("GET", `/parent/${widget.rid}`)).rid).toBe(set.rid);
	expect((await read("PUT", "/widgets/bulk", { widgetRids: [other.rid, "absent"] })).widgets.map((item: {rid: string}) => item.rid)).toEqual([other.rid]);
	expect((await read("GET", `/${set.rid}/widgets/${widget.rid}/releases`)).releases.map((item: {version: string}) => item.version)).toEqual(["1"]);
	expect((await read("GET", `/${set.rid}/widgets/${widget.rid}/releases/1`)).widgetRid).toBe(widget.rid);
	expect((await call("GET", `/${set.rid}/widgets/${widget.rid}/releases/2`)).status).toBe(404);
	const parents = await read("PUT", "/parent/bulk", { widgetRids: [widget.rid, "absent"] });
	expect(Object.keys(parents.widgetSets)).toEqual([widget.rid]);
	expect(parents.widgetSets[widget.rid].name).toBe("renamed");
	const releases = await read("PUT", "/releases/bulk", { releases: [{ widgetSetRid: set.rid, widgetSetVersion: "2" }] });
	expect(releases.releases).toHaveLength(1);
	expect(releases.releases[0].version).toBe("2");
	expect((await read("PUT", "/widgets/id/bulk", { widgetIds: ["chart", "absent"] })).widgets.map((item: {rid: string}) => item.rid)).toContain(widget.rid);
	const selected = await read("PUT", "/widgets/releases/bulk", { requests: [{ widgetRid: widget.rid, widgetSetVersion: "1" }] });
	expect(selected.releases).toHaveLength(1);
	expect(selected.releases[0].version).toBe("1");
	expect((await call("PUT", `/${set.rid}/releases/bulk-delete`, { versions: ["1"] })).status).toBe(204);
	expect((await read("GET", `/${set.rid}/widgets/${widget.rid}/releases`)).releases).toEqual([]);
	expect((await read("GET", `/${set.rid}/releases/2`)).version).toBe("2");
	expect((await call("DELETE", `/${set.rid}/releases/2`)).status).toBe(204);
	expect((await call("GET", `/${set.rid}/releases/2`)).status).toBe(404);
	expect((await call("DELETE", `/${set.rid}/widgets/${other.rid}`)).status).toBe(204);
	expect((await call("GET", `/${set.rid}/widgets/${other.rid}`)).status).toBe(404);
	expect((await read("GET", `/${set.rid}/widgets`)).widgets.map((item: {rid: string}) => item.rid)).toEqual([widget.rid]);
});
