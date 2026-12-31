import { expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, body?: BodyInit) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await dispatch(new Request(url, { method, body }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("source driver coordinates reflect uploaded and deleted archives", async () => {
	const source = `ri.magritte.main.source.${crypto.randomUUID()}`;
	const coordinate = "user-uploaded:test:1";
	const archive = new Uint8Array([80, 75, 3, 4]);
	expect((await call("PUT", `/artifacts-drivers/driver/${source}/${coordinate}`, archive)).status).toBe(204);
	const [stored] = await pg`select archive from magritte_drivers where source_id = ${source} and coordinate = ${coordinate}`;
	expect([...stored.archive]).toEqual([...archive]);
	const replacement = new Uint8Array([1, 2, 3]);
	expect((await call("PUT", `/artifacts-drivers/driver/${source}/${coordinate}`, replacement)).status).toBe(204);
	const overwritten = await pg`select archive from magritte_drivers where source_id = ${source} and coordinate = ${coordinate}`;
	expect(overwritten.map(row => [...row.archive])).toEqual([[...replacement]]);
	const path = `/artifacts-drivers/drivers/${source}`;
	const second = "user-uploaded:test:2";
	expect((await call("PUT", `/artifacts-drivers/driver/${source}/${encodeURIComponent(second)}`, new Uint8Array([7, 8]))).status).toBe(204);
	expect(await (await call("GET", path)).json()).toEqual({ driverMavenCoordinates: [coordinate, second] });
	expect((await call("DELETE", path, JSON.stringify({ driverMavenCoordinates: [coordinate, 12] }))).status).toBe(400);
	expect(await (await call("GET", path)).json()).toEqual({ driverMavenCoordinates: [coordinate, second] });
	expect((await call("DELETE", path, JSON.stringify({ driverMavenCoordinates: [] }))).status).toBe(204);
	const otherSource = `ri.magritte.main.source.${crypto.randomUUID()}`;
	expect((await call("PUT", `/artifacts-drivers/driver/${otherSource}/${coordinate}`, archive)).status).toBe(204);
	const bulk = await call("PUT", "/artifacts-drivers/drivers/sources/bulk", JSON.stringify({ sourceIds: [source, otherSource, "missing", source] }));
	expect(bulk.status).toBe(200);
	expect(await bulk.json()).toEqual({ sourceIdToDriverMavenCoordinates: { [source]: [coordinate, second], [otherSource]: [coordinate], missing: [] } });
	const empty = await call("PUT", "/artifacts-drivers/drivers/sources/bulk", JSON.stringify([]));
	expect(await empty.json()).toEqual({ sourceIdToDriverMavenCoordinates: {} });
	expect((await call("DELETE", path, JSON.stringify({ driverMavenCoordinates: [coordinate] }))).status).toBe(204);
	expect(await (await call("GET", path)).json()).toEqual({ driverMavenCoordinates: [second] });
	expect(await (await call("GET", `/artifacts-drivers/drivers/${otherSource}`)).json()).toEqual({ driverMavenCoordinates: [coordinate] });
	expect((await call("DELETE", path, JSON.stringify({ driverMavenCoordinates: [second] }))).status).toBe(204);
	expect((await call("DELETE", `/artifacts-drivers/drivers/${otherSource}`, JSON.stringify({ driverMavenCoordinates: [coordinate] }))).status).toBe(204);
	const afterDelete = await call("PUT", "/artifacts-drivers/drivers/sources/bulk", JSON.stringify({ sourceIds: [source, otherSource] }));
	expect(afterDelete.status).toBe(200);
	expect(await afterDelete.json()).toEqual({ sourceIdToDriverMavenCoordinates: { [source]: [], [otherSource]: [] } });
	expect(await pg`select coordinate from magritte_drivers where source_id = any(${[source, otherSource]}::text[])`).toEqual([]);
});
