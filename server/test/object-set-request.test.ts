import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(input) }), url, path);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, body: await response.json() };
};

test("request service creates a persistent object set usable by the main service", async () => {
	const definition = { type: "static", static: { objectRids: ["ri.phonograph2-objects.main.object.orders.1001"] } };
	const created = await call("POST", "/quiver/api/object-set-service/v1/objectSets", { securityRid: "ri.compass.main.folder.proj-demo", objectSet: definition });
	expect(created.status).toBe(200);
	expect(created.body.objectSetRid).toStartWith("ri.object-set.main.object-set.");
	const loaded = await call("GET", `/object-set-service/api/objectSets/${encodeURIComponent(created.body.objectSetRid)}`);
	expect(loaded.body.objectSet.objectSet).toEqual(definition);
	expect((await kvGet<Record<string, unknown>>("object-set-service", "temporarySets"))?.[created.body.objectSetRid]).toEqual(definition);
	const second = await call("POST", "/object-set-service/api/object-set-service/v1/objectSets", { objectSet: { type: "static", static: { objectRids: [] } } });
	expect(second.body.objectSetRid).not.toBe(created.body.objectSetRid);
	const path = `/object-set-service/api/objectSets/${encodeURIComponent(created.body.objectSetRid)}`;
	expect((await call("DELETE", path)).status).toBe(200);
	expect((await kvGet<Record<string, unknown>>("object-set-service", "temporarySets"))?.[created.body.objectSetRid]).toBeUndefined();
	expect((await call("DELETE", path)).status).toBe(404);
	const remaining = await call("GET", `/object-set-service/api/objectSets/${encodeURIComponent(second.body.objectSetRid)}`);
	expect(remaining.body.objectSet.objectSet).toEqual({ type: "static", static: { objectRids: [] } });
});
