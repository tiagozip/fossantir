import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";
import { detectionHistogram, type VideoDetection } from "../../web/gotham/video-detections";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

const call = (path: string, init: RequestInit = {}) => fetch(`${server.origin}${path}`, {
	...init,
	headers: { cookie, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
});

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_video_detections", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "video-detections-pass",
	});
	cookie = (await login(server.origin, "admin", "video-detections-pass")).cookie;
}, 180_000);

afterAll(async () => server?.stop());

test("civilian video detections persist and filter by source and inclusive range", async () => {
	const detections = [
		{ sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:10.000Z", count: 2, label: "Ground vehicle" },
		{ sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:20.000Z", count: 5, label: "Passenger" },
		{ sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:20.000Z", count: 3, label: "Ground vehicle" },
		{ sourceId: "feed-other-apron", timestamp: "2026-11-28T14:00:15.000Z", count: 9 },
	];
	for (const detection of detections) {
		const response = await call("/gotham/api/v1/videodetections", { method: "POST", body: JSON.stringify(detection) });
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject(detection);
	}
	const query = new URLSearchParams({ sourceId: "feed-civilian-apron", start: "2026-11-28T14:00:10.000Z", end: "2026-11-28T14:00:19.999Z" });
	const response = await call(`/gotham/api/v1/videodetections?${query}`).then((result) => result.json());
	expect(response.data).toHaveLength(1);
	expect(response.data[0]).toMatchObject({ sourceId: "feed-civilian-apron", count: 2, timestamp: "2026-11-28T14:00:10.000Z" });
	const fullRange = new URLSearchParams({ sourceId: "feed-civilian-apron", start: "2026-11-28T14:00:20.000Z", end: "2026-11-28T14:00:20.000Z" });
	expect((await call(`/gotham/api/v1/videodetections?${fullRange}`).then((result) => result.json())).data.map((item: { count: number }) => item.count)).toEqual([5, 3]);

	expect((await call("/gotham/api/v1/videodetections", { method: "POST", body: JSON.stringify({ sourceId: "feed-civilian-apron", timestamp: "not-a-time", count: 1 }) })).status).toBe(400);
	expect((await call("/gotham/api/v1/videodetections", { method: "POST", body: JSON.stringify({ sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:10Z", count: 0 }) })).status).toBe(400);
	expect((await call("/gotham/api/v1/videodetections", { method: "POST", body: JSON.stringify({ sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:10Z", count: "3" }) })).status).toBe(400);
	expect((await call("/gotham/api/v1/videodetections", { method: "POST", body: JSON.stringify({ sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:10Z", count: 1_000_000_001 }) })).status).toBe(400);
	expect((await call("/gotham/api/v1/videodetections?start=not-a-time")).status).toBe(400);
	expect((await call("/gotham/api/v1/videodetections?start=2026-11-28T14%3A01%3A00Z&end=2026-11-28T14%3A00%3A00Z")).status).toBe(400);
	const all = await call("/gotham/api/v1/videodetections").then((result) => result.json());
	expect(all.data).toHaveLength(4);
});

test("histogram bins sum counts, exclude out-of-range detections and scale to the peak", () => {
	const start = Date.parse("2026-11-28T14:00:00.000Z");
	const detections: VideoDetection[] = [
		{ id: "a", sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:00.000Z", count: 2 },
		{ id: "b", sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:14.999Z", count: 3 },
		{ id: "c", sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:15.000Z", count: 10 },
		{ id: "d", sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:01:00.000Z", count: 4 },
		{ id: "early", sourceId: "feed-civilian-apron", timestamp: "2026-11-28T13:59:59.999Z", count: 100 },
		{ id: "late", sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:01:00.001Z", count: 100 },
		{ id: "invalid", sourceId: "feed-civilian-apron", timestamp: "2026-11-28T14:00:10.000Z", count: Number.NaN },
	];
	const bins = detectionHistogram(detections, start, 60, 4);
	expect(bins.map((bin) => bin.count)).toEqual([5, 10, 0, 4]);
	expect(bins.map((bin) => bin.h)).toEqual([35, 70, 0, 28]);
	expect(detectionHistogram([], start, 60, 4)).toEqual([
		{ i: 0, count: 0, h: 0 },
		{ i: 1, count: 0, h: 0 },
		{ i: 2, count: 0, h: 0 },
		{ i: 3, count: 0, h: 0 },
	]);
});
