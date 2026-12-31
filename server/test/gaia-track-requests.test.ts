import { expect, test } from "bun:test";
import { trackRequests } from "../../web/gotham/gaia-track-requests";
import type { TrackRequest } from "../../web/gotham/gaia-panels";

test("deferred marker add survives a subsequent task request", () => {
	const add: TrackRequest = { key: '["fleet","2"]', action: "add", nonce: 1 };
	const task: TrackRequest = { key: add.key, action: "task", nonce: 1 };
	const queued = trackRequests(trackRequests([], { type: "enqueue", request: add }), { type: "enqueue", request: task });
	expect(queued).toEqual([add, task]);
	const remaining = trackRequests(queued, { type: "done", request: add });
	expect(remaining).toEqual([task]);
	expect(trackRequests(remaining, { type: "done", request: task })).toEqual([]);
});

test("repeated completion cannot consume a newer request", () => {
	const add: TrackRequest = { key: "van", action: "add", nonce: 1 };
	const task: TrackRequest = { key: "van", action: "task", nonce: 2 };
	const queued = [add, task];
	expect(trackRequests(queued, { type: "done", request: task })).toBe(queued);
	const remaining = trackRequests(queued, { type: "done", request: add });
	expect(trackRequests(remaining, { type: "done", request: add })).toBe(remaining);
	expect(queued).toEqual([add, task]);
});

test("leaving Live tracks clears every deferred request", () => {
	const request: TrackRequest = { key: "van", action: "add", nonce: 1 };
	const queued = [request, { ...request, action: "task" as const }];
	expect(trackRequests(queued, { type: "clear" })).toEqual([]);
	expect(trackRequests([], { type: "done", request })).toEqual([]);
});
