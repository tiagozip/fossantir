import { expect, test } from "bun:test";
import { kvGet } from "../db";
import mio from "../services/mio";

const call = async (method: string, path: string, payload?: unknown, headers?: HeadersInit) => {
	const url = new URL(`http://localhost/mio/api${path}`);
	const response = await mio.handle({ req: new Request(url, { method, headers, body: method === "PUT" ? String(payload) : undefined }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
};

test("streaming video reads activity, paginated indexes and merged coverage from uploaded segments", async () => {
	const set = (await call("POST", "/media-set", { name: "stream coverage", parentRid: "ri.compass.main.folder.root", mediaSchema: { type: "streamingVideo", streamingVideo: {} } })).data.mediaSetRid;
	const id = (await call("POST", `/media-set/${set}/streaming-items`, { mediaItemPath: "live.m3u8" })).data.mediaItemRid;
	expect((await call("GET", `/streaming-video-set/${set}/items/${id}/state`)).data.streamState).toBe("INACTIVE");
	const start = Date.now() - 20_000;
	for (const [segmentId, offset, duration, trackType, segmentKind] of [
		["init", 0, 0, "VIDEO", "INIT"],
		["one", 0, 5000, "VIDEO", "MEDIA"],
		["two", 5000, 5000, "VIDEO", "MEDIA"],
		["three", 15000, 3000, "AUDIO", "MEDIA"],
	] as const) {
		const urls = (await call("POST", `/media-set/${set}/streaming-segment-write-signed-urls`, { mediaItemRid: id, segmentIds: [segmentId] })).data.urls;
		const url = new URL(urls[segmentId]);
		expect((await call("PUT", url.pathname.slice("/mio/api".length) + url.search, segmentId, { "x-start-timestamp-ms": String(start + offset), "x-duration-ms": String(duration), "x-track-type": trackType, "x-segment-kind": segmentKind })).status).toBe(204);
	}
	const stored = await kvGet<{ segmentMetadata: Record<string, unknown> }>("mio-streaming", `${set}/${id}`);
	expect(stored?.segmentMetadata.two).toEqual({ startTimestampMs: start + 5000, endTimestampMs: start + 10000, trackType: "VIDEO", segmentKind: "MEDIA" });
	const state = (await call("GET", `/streaming-video-set/${set}/items/${id}/state`)).data;
	expect(state).toEqual({ streamState: "ACTIVE", firstSegmentTimestampMs: start, lastSegmentTimestampMs: start + 18000 });
	const activity = (await call("PUT", `/streaming-video-set/${set}/items-activity`, { mediaItemRids: [id, "missing"] })).data;
	expect((await call("PUT", `/streaming-video-set/${set}/items-activity`, { mediaItemRids: [] })).data).toEqual({});
	expect(activity[id]).toEqual(state);
	expect(activity.missing.streamState).toBe("NOT_FOUND");
	const coverage = (await call("GET", `/streaming-video-set/${set}/items/${id}/coverage`)).data;
	expect(coverage.spans).toEqual([{ startTimestampMs: start, endTimestampMs: start + 10000 }, { startTimestampMs: start + 15000, endTimestampMs: start + 18000 }]);
	expect((await call("GET", `/streaming-video-set/${set}/items/${id}/coverage?fromTimestampMs=${start + 3000}&toTimestampMs=${start + 8000}`)).data.spans).toEqual([{ startTimestampMs: start + 3000, endTimestampMs: start + 8000 }]);
	const index = (await call("GET", `/streaming-video-set/${set}/items/${id}/segment-index?trackType=VIDEO&segmentKind=MEDIA&pageSize=1`)).data;
	expect(index.segments.map((entry: { segmentId: string }) => entry.segmentId)).toEqual(["one"]);
	expect(index.nextPageToken).toBe("1");
	expect((await call("GET", `/streaming-video-set/${set}/items/${id}/segment-index?trackType=AUDIO&segmentKind=MEDIA`)).data.segments.map((entry: { segmentId: string }) => entry.segmentId)).toEqual(["three"]);
	expect((await call("GET", `/streaming-video-set/${set}/items/${id}/segment-index?trackType=VIDEO&segmentKind=MEDIA&pageSize=1&pageToken=1`)).data.segments[0].segmentId).toBe("two");
	const listed = (await call("GET", `/streaming-video-set/${set}/items/${id}/segments?trackType=VIDEO&segmentKind=MEDIA&sortOrder=DESCENDING&pageSize=1&includeMatchingInits=true`)).data;
	expect(listed.segments.map((entry: { segmentId: string }) => entry.segmentId)).toEqual(["init", "two"]);
	expect((await call("GET", `/streaming-video-set/${set}/items/${id}/segments?trackType=AUDIO`)).data.segments.map((entry: { segmentId: string }) => entry.segmentId)).toEqual(["three"]);
	const url = new URL(listed.segments[1].url);
	const binary = await mio.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	expect(await binary?.text()).toBe("two");
	expect((await call("GET", `/streaming-video-set/${set}/items/${id}/state`, undefined, { ReadToken: "invalid" })).status).toBe(403);
});
