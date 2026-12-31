import { expect, test } from "bun:test";
import { branches, resources } from "../lib/store";
import catalog from "../services/foundry-stream-catalog";
import proxy from "../services/foundry-stream-proxy";
import tracks from "../services/track-correlation";

const call = async (service: typeof tracks, prefix: string, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const tc = (method: string, path: string, data?: unknown) => call(tracks, "/track-correlation/api", method, path, data);

const base = Date.parse("2026-11-26T12:00:00Z");
const at = (seconds: number) => new Date(base + seconds * 1000).toISOString();

test("observations close in space and time join one track and far ones start another", async () => {
	const correlator = await (await tc("POST", "/correlators", { maxDistanceMeters: 200, maxGapSeconds: 30 })).json();
	const result = await (
		await tc("POST", `/correlators/${correlator.rid}/observations`, {
			observations: [
				{ latitude: 38.7, longitude: -9.14, timestamp: at(0), sensor: "radar" },
				{ latitude: 51.5, longitude: -0.12, timestamp: at(0), sensor: "ais" },
				{ latitude: 38.7009, longitude: -9.14, timestamp: at(10), sensor: "ais" },
				{ latitude: 38.7018, longitude: -9.14, timestamp: at(20), sensor: "radar" },
				{ latitude: 38.7027, longitude: -9.14, timestamp: at(200) },
				{ latitude: "x", longitude: 0, timestamp: at(0) },
			],
		})
	).json();
	expect(result.trackCount).toBe(3);
	expect(result.trackIds[0]).toBe(result.trackIds[2]);
	expect(result.trackIds[2]).toBe(result.trackIds[3]);
	expect(result.trackIds[1]).not.toBe(result.trackIds[0]);
	expect(result.trackIds[4]).not.toBe(result.trackIds[0]);
	expect(result.trackIds[5]).toBeNull();

	const list = await (await tc("GET", `/correlators/${correlator.rid}/tracks`)).json();
	expect(list.totalCount).toBe(3);
	const lisbon = list.data.find((item: { __primaryKey: string }) => item.__primaryKey === result.trackIds[0]);
	expect(lisbon).toMatchObject({ __apiName: "Track", pointCount: 3, sensors: ["ais", "radar"] });
	expect(lisbon.distanceMeters).toBeGreaterThan(190);
	expect(lisbon.distanceMeters).toBeLessThan(210);

	const speed = await (
		await tc("GET", `/correlators/${correlator.rid}/tracks/${result.trackIds[0]}/timeseries/speed/points`)
	).json();
	expect(speed.data).toHaveLength(2);
	expect(speed.data[0].value).toBeGreaterThan(9.5);
	expect(speed.data[0].value).toBeLessThan(10.5);
	const lat = await (
		await tc("GET", `/correlators/${correlator.rid}/tracks/${result.trackIds[0]}/timeseries/latitude/points`)
	).json();
	expect(lat.data.map((point: { value: number }) => point.value)).toEqual([38.7, 38.7009, 38.7018]);
	expect((await tc("GET", `/correlators/${correlator.rid}`)).status).toBe(200);
	expect((await tc("GET", `/correlators/${correlator.rid}/tracks/nope`)).status).toBe(404);
	const described = await (await tc("GET", `/correlators/${correlator.rid}`)).json();
	expect(described).toMatchObject({ observationCount: 5, rejectedCount: 1, trackCount: 3 });
});

test("out of order observations are slotted by time and speed widens the gate", async () => {
	const correlator = await (
		await tc("POST", "/correlators", { maxDistanceMeters: 50, maxGapSeconds: 60, maxSpeedMps: 20 })
	).json();
	const { trackIds } = await (
		await tc("POST", `/correlators/${correlator.rid}/observations`, {
			observations: [
				{ latitude: 0, longitude: 0, timestamp: at(20) },
				{ latitude: 0, longitude: 0.0018, timestamp: at(40) },
				{ latitude: 0, longitude: 0.0009, timestamp: at(30) },
			],
		})
	).json();
	expect(new Set(trackIds).size).toBe(1);
	const lon = await (await tc("GET", `/correlators/${correlator.rid}/tracks/${trackIds[0]}/timeseries/longitude/points`)).json();
	expect(lon.data.map((point: { value: number }) => point.value)).toEqual([0, 0.0009, 0.0018]);
});

test("a correlator bound to a stream backfills and then follows new records", async () => {
	const rid = `ri.foundry.main.dataset.track-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({ rid, name: rid, type: "dataset", parent: "ri.compass.main.folder.datasets", createdBy: "test", createdAt: now, updatedAt: now } as (typeof resources)[number]);
	branches.push({ id: "master", rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid: rid, parentBranchId: null, createdAt: now });
	const { viewRid } = await (await call(catalog, "/stream-catalog/api", "POST", "/catalog/streams3", { datasetRid: rid })).json();
	const push = (record: unknown) =>
		call(proxy, "/stream-proxy/api", "POST", `/streams/${rid}/branches/master/jsonRecord`, record);
	await push({ lat: 10, lon: 10, ts: base });
	const correlator = await (
		await tc("POST", "/correlators", { streamViewRid: viewRid, latField: "lat", lonField: "lon", timeField: "ts" })
	).json();
	expect(correlator.trackCount).toBe(1);
	await push({ lat: 10.001, lon: 10, ts: base + 5000 });
	await push({ lat: -10, lon: -10, ts: base + 5000 });
	const list = await (await tc("GET", `/correlators/${correlator.rid}/tracks`)).json();
	expect(list.totalCount).toBe(2);
	expect(list.data.map((item: { pointCount: number }) => item.pointCount).sort()).toEqual([1, 2]);
	expect((await tc("DELETE", `/correlators/${correlator.rid}`)).status).toBe(204);
	expect((await tc("POST", "/correlators", { streamViewRid: "ri.nope" })).status).toBe(404);
});
