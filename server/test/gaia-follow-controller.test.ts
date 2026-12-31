import { expect, test } from "bun:test";
import { createGaiaFollow, GaiaFollowHttpError, type GaiaFollowSession, type GaiaFollowState } from "../../web/gotham/gaia-follow";

const state = (lon: number): GaiaFollowState => ({ camera: { lon, lat: 50, zoom: 9, bearing: 15, pitch: 10, width: 800, height: 600 }, cursor: null, selection: null });
const initial: GaiaFollowSession = {
	id: "test/code",
	mapId: "map",
	participantId: "a",
	leaderId: "a",
	participants: [{ id: "a", displayName: "Ada" }, { id: "b", displayName: "Ben" }],
	revision: 1,
	state: state(1),
};

type Post = NonNullable<Parameters<typeof createGaiaFollow>[2]>;
type Status = Parameters<Parameters<typeof createGaiaFollow>[1]>[0];
const deferred = () => Promise.withResolvers<GaiaFollowSession>();

const harness = (respond: Post) => {
	let now = 0;
	let status: Status;
	const timers = new Map<() => void, number>();
	const calls: { action: string | undefined; body: object; signal?: AbortSignal; keepalive?: boolean }[] = [];
	const cameras: GaiaFollowState[] = [];
	const follow = createGaiaFollow(
		{ mapId: "map", onCamera: (snapshot) => cameras.push(snapshot) },
		(value) => { status = value; },
		(path, body, signal, keepalive) => {
			calls.push({ action: path.split("/").at(-1), body, signal, keepalive });
			return respond(path, body, signal, keepalive);
		},
		{ now: () => now, schedule: (fn, delay) => {
			timers.set(fn, now + delay);
			return () => { timers.delete(fn); };
		} },
	);
	const advance = async (ms: number) => {
		const finish = now + ms;
		for (;;) {
			await Promise.resolve();
			const next = [...timers].sort((a, b) => a[1] - b[1])[0];
			if (!next || next[1] > finish) break;
			const [fn, at] = next;
			timers.delete(fn);
			now = at;
			fn();
		}
		now = finish;
	};
	return { follow, calls, cameras, advance, timers, status: () => status };
};

const action = (path: string) => path.split("/").at(-1);

test("throttles latest state, orders in-flight writes, then hands off the final snapshot", async () => {
	const first = deferred();
	let count = 0;
	let server = initial;
	const h = harness(async (path, body) => {
		if (action(path) === "state") {
			if (++count === 1) server = await first.promise;
			else server = { ...server, revision: server.revision + 1, state: (body as { state: GaiaFollowState }).state };
		}
		if (action(path) === "handoff") server = { ...server, revision: server.revision + 1, leaderId: "b" };
		return server;
	});
	await h.follow.start(state(1));
	h.follow.publish(state(2));
	await h.advance(0);
	h.follow.publish(state(3));
	h.follow.publish(state(4));
	h.follow.handoff("b");
	await h.advance(50);
	expect(h.calls.map((call) => call.action)).toEqual(["", "state"]);
	first.resolve({ ...initial, state: state(2), revision: 2 });
	await h.advance(69);
	expect(h.calls).toHaveLength(2);
	await h.advance(1);
	await h.advance(0);
	expect(h.calls.map((call) => call.action)).toEqual(["", "state", "state", "handoff"]);
	expect(h.calls[2]?.body).toEqual({ participantId: "a", expectedRevision: 2, state: state(4) });
	expect(h.calls[3]?.body).toEqual({ participantId: "a", expectedRevision: 3, targetParticipantId: "b" });
	expect(h.cameras).toEqual([state(4)]);
	expect(h.status()).toMatchObject({ busy: false, session: { leaderId: "b" } });
	h.follow.publish(state(5));
	await h.advance(0);
	expect(h.calls).toHaveLength(4);
});

test("joins the correct map, syncs followers only, rejects stale reads and takes new leadership from polls", async () => {
	const follower = { ...initial, leaderId: "b", revision: 3 };
	const updates = [
		{ ...follower, revision: 2, state: state(90) },
		{ ...follower, revision: 4, state: state(2) },
		{ ...follower, revision: 5 },
		{ ...follower, revision: 6, leaderId: "a" },
	];
	let sentState: object | undefined;
	const h = harness(async (path, body) => {
		if (action(path) === "join") {
			expect(path).toBe("/test%2Fcode/join");
			return follower;
		}
		if (action(path) === "heartbeat") return updates.shift();
		sentState = body;
		return { ...initial, revision: 7, state: state(5) };
	});
	await h.follow.join(" test/code ");
	expect(h.calls[0]?.body).toEqual({ mapId: "map" });
	await h.advance(250);
	expect(h.cameras).toEqual([state(1)]);
	await h.advance(750);
	expect(h.cameras).toEqual([state(1), state(2), state(1)]);
	expect(h.status().session?.leaderId).toBe("a");
	h.follow.publish(state(5));
	await h.advance(0);
	expect(sentState).toEqual({ participantId: "a", expectedRevision: 6, state: state(5) });
	expect(h.cameras).toHaveLength(3);
});

test("cursor-only updates do not invalidate the follower's map camera", async () => {
	let snapshot = { ...initial, leaderId: "b" };
	const h = harness(async () => structuredClone(snapshot));
	await h.follow.join(initial.id);
	const camera = h.status().session?.state.camera;
	snapshot = { ...snapshot, revision: 2, state: { ...snapshot.state, cursor: { lon: 1, lat: 50 } } };
	await h.advance(250);
	expect(h.status().session?.state.cursor).toEqual({ lon: 1, lat: 50 });
	expect(h.status().session?.state.camera).toBe(camera);
	snapshot = { ...snapshot, revision: 3, state: { ...snapshot.state, camera: { ...snapshot.state.camera, width: 640 } } };
	await h.advance(250);
	expect(h.status().session?.state.camera).not.toBe(camera);
	expect(h.status().session?.state.camera.width).toBe(640);
});

test("unchanged heartbeats retain the rendered snapshot unless selection access changes", async () => {
	let snapshot: GaiaFollowSession = { ...initial, leaderId: "b", state: { ...state(1), selection: { type: "Place", key: "1" } } };
	const h = harness(async () => structuredClone(snapshot));
	await h.follow.join(initial.id);
	const joined = h.status();
	await h.advance(750);
	expect(h.status()).toBe(joined);
	snapshot = { ...snapshot, state: state(1) };
	await h.advance(250);
	expect(h.status().session?.state.selection).toBeNull();
	expect(h.cameras).toHaveLength(2);
});

test("keeps follower state during brief disconnects and expires a hanging poll at the grace deadline", async () => {
	const follower = { ...initial, leaderId: "b" };
	const late = deferred();
	let poll = 0;
	const h = harness(async (path) => {
		if (action(path) !== "heartbeat") return follower;
		poll++;
		if (poll === 1) throw new Error("offline");
		if (poll === 2) return { ...follower, state: state(2), revision: 2 };
		return late.promise;
	});
	await h.follow.join(initial.id);
	await h.advance(250);
	expect(h.status()).toMatchObject({ reconnecting: true, session: follower });
	await h.advance(1_000);
	expect(h.status().reconnecting).toBe(false);
	expect(h.cameras).toEqual([state(1), state(2)]);
	await h.advance(14_999);
	expect(h.status().session).toBeDefined();
	const stalePoll = h.calls.at(-1);
	await h.advance(1);
	expect(h.status()).toMatchObject({ session: undefined, reconnecting: false, error: expect.stringContaining("disconnected") });
	expect(stalePoll?.signal?.aborted).toBe(true);
	expect(h.calls.at(-1)).toMatchObject({ action: "leave", keepalive: true });
	late.resolve({ ...follower, revision: 3, state: state(8) });
	await h.advance(10_000);
	expect(h.cameras).toEqual([state(1), state(2)]);
	expect(h.timers.size).toBe(0);
});

test("polls visible followers four times as often as hidden followers or leaders", async () => {
	let server = { ...initial, leaderId: "b" };
	const h = harness(async () => server);
	await h.follow.join(initial.id);
	const polls = () => h.calls.filter((call) => call.action === "heartbeat").length;
	await h.advance(1_000);
	expect(polls()).toBe(4);
	h.follow.setVisible(false);
	await h.advance(1_500);
	expect(polls()).toBe(5);
	h.follow.setVisible(true);
	server = { ...server, revision: 2, leaderId: "a" };
	await h.advance(0);
	expect(polls()).toBe(6);
	await h.advance(1_000);
	expect(polls()).toBe(7);
});

test("leaves stale join responses and does not emit after disposal", async () => {
	const request = deferred();
	const h = harness(async (path) => action(path) === "join" ? request.promise : undefined);
	const connecting = h.follow.join(initial.id);
	h.follow.dispose();
	request.resolve({ ...initial, leaderId: "b" });
	await connecting;
	expect(h.cameras).toHaveLength(0);
	expect(h.calls).toHaveLength(2);
	expect(h.calls.at(-1)).toMatchObject({ action: "leave", body: { participantId: "a" }, keepalive: true });
	expect(h.timers.size).toBe(0);
});

test("reconciles timed-out writes and retries only the newest snapshot against a current revision", async () => {
	let server = initial;
	let writes = 0;
	const h = harness(async (path, body) => {
		if (action(path) !== "state") return server;
		const write = body as { expectedRevision: number; state: GaiaFollowState };
		if (++writes === 2) {
			server = { ...server, revision: 3 };
			throw new GaiaFollowHttpError(409);
		}
		expect(write.expectedRevision).toBe(server.revision);
		server = { ...server, revision: server.revision + 1, state: write.state };
		if (writes === 1) throw new Error("response lost after write");
		return server;
	});
	await h.follow.start(state(1));
	h.follow.publish(state(2));
	await h.advance(0);
	expect(h.status().reconnecting).toBe(true);
	h.follow.publish(state(3));
	h.follow.publish(state(4));
	await h.advance(1_000);
	h.follow.publish(state(5));
	await h.advance(120);
	expect(h.calls.map((call) => call.action)).toEqual(["", "state", "heartbeat", "state", "heartbeat", "state"]);
	expect(h.calls.at(-1)?.body).toEqual({ participantId: "a", expectedRevision: 3, state: state(5) });
	expect(h.status()).toMatchObject({ reconnecting: false, session: { revision: 4, state: state(5) } });
});

test("refreshes once before retrying a handoff rejected for a stale roster revision", async () => {
	const stale = () => new GaiaFollowHttpError(409, "Gotham:FollowAlongStaleRevision");
	const h = harness(async (path, body) => {
		if (action(path) === "heartbeat") return { ...initial, revision: 2 };
		if (action(path) === "handoff") {
			if ((body as { expectedRevision: number }).expectedRevision === 1) throw stale();
			return { ...initial, revision: 3, leaderId: "b" };
		}
		return initial;
	});
	await h.follow.start(state(1));
	h.follow.handoff("b");
	await h.advance(0);
	expect(h.calls.map(call => call.action)).toEqual(["", "handoff", "heartbeat", "handoff"]);
	expect(h.status()).toMatchObject({ busy: false, reconnecting: false, error: undefined, session: { leaderId: "b" } });
});

test("does not retry handoff if the refreshed roster no longer contains the recipient", async () => {
	const h = harness(async path => {
		if (action(path) === "handoff") throw new GaiaFollowHttpError(409, "Gotham:FollowAlongStaleRevision");
		if (action(path) === "heartbeat") return { ...initial, revision: 2, participants: [initial.participants[0]] };
		return initial;
	});
	await h.follow.start(state(1));
	h.follow.handoff("b");
	await h.advance(0);
	expect(h.calls.map(call => call.action)).toEqual(["", "handoff", "heartbeat"]);
	expect(h.status()).toMatchObject({ busy: false, reconnecting: false, error: "The selected participant is no longer following." });
});

test("does not loop on repeated stale handoff revisions", async () => {
	let revision = 1;
	const h = harness(async path => {
		if (action(path) === "handoff") throw new GaiaFollowHttpError(409, "Gotham:FollowAlongStaleRevision");
		if (action(path) === "heartbeat") return { ...initial, revision: ++revision };
		return initial;
	});
	await h.follow.start(state(1));
	h.follow.handoff("b");
	await h.advance(1_000);
	expect(h.calls.filter(call => call.action === "handoff")).toHaveLength(2);
	expect(h.status().busy).toBe(false);
	expect(h.status().error).toContain("Could not hand off control");
});

test("clears the uncertain handoff alert once a heartbeat confirms the transfer", async () => {
	let server = initial;
	const h = harness(async path => {
		if (action(path) === "handoff") {
			server = { ...server, revision: 2, leaderId: "b" };
			throw new Error("response lost");
		}
		return server;
	});
	await h.follow.start(state(1));
	h.follow.handoff("b");
	await h.advance(0);
	expect(h.status().reconnecting).toBe(true);
	expect(h.status().error).toContain("confirm the handoff");
	await h.advance(1_000);
	expect(h.status().session?.leaderId).toBe("b");
	expect(h.status().error).toBeUndefined();
});

test("reconciles lost leadership on conflict and exits on terminal membership response", async () => {
	let heartbeat = 0;
	const h = harness(async (path) => {
		switch (action(path)) {
			case "state": throw new GaiaFollowHttpError(409);
			case "heartbeat": {
				if (heartbeat++ > 0) throw new GaiaFollowHttpError(404);
				return { ...initial, leaderId: "b", revision: 2 };
			}
			default: return initial;
		}
	});
	await h.follow.start(state(1));
	h.follow.publish(state(2));
	await h.advance(0);
	expect(h.status().session?.leaderId).toBe("b");
	expect(h.cameras).toEqual([state(1)]);
	await h.advance(1_000);
	expect(h.status().session).toBeUndefined();
	expect(h.timers.size).toBe(0);
});
