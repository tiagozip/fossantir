import { expect, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import management from "../services/geotime-management";
import type search from "../services/geotime-search";
import aiFde from "../services/ai-fde";

const call = async (service: typeof search, method: string, path: string, value: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

const binary = async (path: string, value: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({ req: new Request(url), url, path: url.pathname, method: "PUT", body: async () => value });
	expect(response?.status).toBe(200);
	expect(response?.headers.get("content-type")).toBe("application/octet-stream");
	return { rows: tableFromIPC(new Uint8Array(await (response as Response).arrayBuffer())).toArray().map((row) => row.toJSON()), next: response?.headers.get("x-next-page-token") ?? null };
};

test("v1 and v2 search dataset-backed tracks by time and geometry", async () => {
	const datasetRid = createDatasetAt("/geotime-search-019");
	commitCsv(datasetRid, "master", "SNAPSHOT", "trackId,latitude,longitude,timestamp\na,1,2,2026-01-01T00:00:00Z\na,3,4,2026-01-02T00:00:00Z\nb,8,9,2026-01-01T00:00:00Z\n", [
		{ name: "trackId", type: "STRING", nullable: false },
		{ name: "latitude", type: "DOUBLE", nullable: false },
		{ name: "longitude", type: "DOUBLE", nullable: false },
		{ name: "timestamp", type: "TIMESTAMP", nullable: false },
	]);
	const datasourceRid = "ri.geotime.main.datasource.search-019";
	await call(management, "POST", "/management/register/datasource", { datasetRid, datasourceRid });
	const query = { type: "time", time: { gte: "2026-01-02T00:00:00Z" } };
	for (const [paths, source] of [
		[{ ids: "/search/tracks/ids", binary: "/search/tracks/observations", observations: "/search/tracks/observations/deserialized", latest: "/search/latest" }, { datasourceRid }],
		[{ ids: "/v2/search/tracks/ids", binary: "/v2/search/tracks/observations", observations: "/v2/search/tracks/observations/deserialized", latest: "/v2/search/latest" }, { datasetAndBranch: { datasetRid, branch: "master" } }],
	] as const) {
		const ids = await call(aiFde, "PUT", paths.ids, { ...source, set: { type: "filtered", filtered: query } });
		expect(ids.tracks).toEqual(["a"]);
		const tracks = await call(aiFde, "PUT", paths.observations, { ...source, tracks: ["a"], query });
		expect(tracks.response.a.latitudes).toEqual([3]);
		expect(tracks.response.a.timestamps).toEqual([Date.parse("2026-01-02T00:00:00Z")]);
		const bin = await binary(paths.binary, { ...source, query });
		expect(bin.rows).toEqual([{ trackId: "a", latitude: 3, longitude: 4, timestamp: Date.parse("2026-01-02T00:00:00Z") }]);
		const everything = await binary(paths.binary, { ...source, pageSize: 1 });
		expect(everything.rows.map((row) => row.trackId)).toEqual(["a", "a"]);
		expect(everything.next).toBe("1");
		expect((await binary(paths.binary, { ...source, pageSize: 1, pageToken: everything.next })).rows.map((row) => row.trackId)).toEqual(["b"]);
		const latest = await call(aiFde, "PUT", paths.latest, { ...source, tracks: ["a"] });
		expect(latest.response.a.latitude).toBe(3);
		const first = await call(aiFde, "PUT", paths.ids, { ...source, pageSize: 1 });
		expect(first.tracks).toEqual(["a"]);
		expect((await call(aiFde, "PUT", paths.ids, { ...source, pageSize: 1, pageToken: first.nextPageToken })).tracks).toEqual(["b"]);
		const geo = { type: "geotime", geotime: { time: {}, geo: { geometry: { type: "Polygon", coordinates: [[[1,0],[5,0],[5,4],[1,4],[1,0]]] } } } };
		expect((await call(aiFde, "PUT", paths.ids, { ...source, set: { type: "filtered", filtered: geo } })).tracks).toEqual(["a"]);
		expect((await call(aiFde, "PUT", paths.ids, { ...source, set: { type: "tracks", tracks: ["b"] } })).tracks).toEqual(["b"]);
	}
});
