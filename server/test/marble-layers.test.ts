import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(
		new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) }),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
};
const route = (path: string, rid: string) => `/ai-fde/api${path.replace("{layerRid}", rid)}`;
const get = (rid: string) => call("GET", route("/layers/v1/{layerRid}", rid));
const sync = (rid: string) => call("GET", route("/layers/v1/{layerRid}/sync-state", rid));
const parentOf = (rid: string) => call("GET", route("/layers/v1/{layerRid}/tiered-layer", rid));
const create = (metadata: unknown) => call("POST", "/ai-fde/api/layers/v1/create", { metadata });
const remove = (rid: string) => call("DELETE", route("/layers/v1/{layerRid}/delete", rid));

test("marble layer lifecycle persists metadata, sync revision and tier relationships", async () => {
	const created = await create({ layerMinimumZoom: 1, layerMaximumZoom: 10 });
	expect(created.status).toBe(200);
	const parent = created.data.layerRid;
	const child = (await create({ layerMinimumZoom: 2, layerMaximumZoom: 8 })).data.layerRid;
	expect(child).not.toBe(parent);
	try {
		expect((await get(parent)).data).toMatchObject({ layerRid: parent, metadata: { layerMaximumZoom: 10 }, revision: 1 });
		expect((await get(child)).data.metadata.layerMinimumZoom).toBe(2);
		expect((await sync(parent)).data).toEqual({ status: "UNREGISTERED", revision: 1 });
		expect((await call("POST", route("/layers/v1/{layerRid}/update", parent), { metadata: { layerMaximumZoom: 12 } })).status).toBe(204);
		expect((await get(parent)).data).toMatchObject({ metadata: { layerMinimumZoom: 1, layerMaximumZoom: 12 }, revision: 2 });
		expect((await call("POST", route("/layers/v1/{layerRid}/register-sync", parent))).status).toBe(204);
		const registered = await sync(parent);
		expect(registered.status).toBe(200);
		expect(registered.data).toMatchObject({ status: "REGISTERED", revision: 2 });
		expect(Number.isNaN(Date.parse(registered.data.registeredAt))).toBe(false);
		expect((await sync(child)).data.status).toBe("UNREGISTERED");
		expect((await call("POST", route("/layers/v1/{layerRid}/tiered-layer-update", parent), { subLayerRids: [child, child] })).status).toBe(204);
		expect((await get(parent)).data).toMatchObject({ subLayerRids: [child], revision: 3 });
		expect((await parentOf(child)).data.tieredLayerRid).toBe(parent);
		expect((await call("POST", route("/layers/v1/{layerRid}/tiered-layer-update", child), { subLayerRids: [parent] })).status).toBe(400);
		expect((await get(child)).data.subLayerRids).toEqual([]);
		expect((await remove(parent)).status).toBe(204);
		expect((await get(parent)).status).toBe(404);
		expect((await parentOf(child)).data.tieredLayerRid).toBeNull();
		expect((await get(child)).status).toBe(200);
	} finally {
		await remove(parent);
		await remove(child);
	}
});

test("invalid marble zoom bounds do not change stored metadata", async () => {
	expect((await create({ layerMinimumZoom: 12, layerMaximumZoom: 4 })).status).toBe(400);
	const rid = (await create({ layerMinimumZoom: 3, layerMaximumZoom: 7 })).data.layerRid;
	try {
		expect((await call("POST", route("/layers/v1/{layerRid}/update", rid), { metadata: { layerMaximumZoom: 2 } })).status).toBe(400);
		expect((await get(rid)).data).toMatchObject({ metadata: { layerMinimumZoom: 3, layerMaximumZoom: 7 }, revision: 1 });
	} finally {
		await remove(rid);
	}
});
