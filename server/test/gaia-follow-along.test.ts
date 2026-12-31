import { expect, test } from "bun:test";
import type { CurrentUser } from "../lib/current-user";
import { createFollowAlong } from "../lib/gaia-follow-along";

const base = "/gotham/api/gaia/follow-along";
const leader: CurrentUser = { id: "leader", username: "leader", displayName: "Leader", email: "", isAdmin: false };
const follower: CurrentUser = { ...leader, id: "follower", username: "follower", displayName: "Follower" };
const state = { camera: { lon: 2, lat: 48, zoom: 9, bearing: 0, pitch: 20, width: 1200, height: 800 }, cursor: { lon: 3, lat: 49 }, selection: { type: "Vessel", key: "A" } };

const fixture = () => {
	let now = 0;
	const service = createFollowAlong(() => now);
	const revoked = new Set<string>();
	let hideSelection = false;
	let admissions = 0;
	let limit = 1000;
	const call = async (who: CurrentUser, suffix = "", input?: unknown, method = "POST") => {
		const url = new URL(`${base}${suffix}`, "http://localhost");
		const response = await service.handle(who, url.pathname, method, url, async () => input, {
			canReadMap: async (id) => id === "map-one" && !revoked.has(who.id),
			canReadSelection: async () => !hideSelection,
			limitAdmission: () => ++admissions > limit ? new Response(null, { status: 429 }) : undefined,
		});
		if (!response) throw new Error("Unmatched route");
		return { response, status: response.status, data: response.status === 204 || response.status === 429 ? null : await response.json() };
	};
	const create = async (who = leader) => {
		const result = await call(who, "", { mapId: "map-one", state });
		expect(result.status).toBe(200);
		return result.data;
	};
	return { call, create, revoked, sweep: service.sweep, advance: (ms: number) => { now += ms; }, hideSelection: () => { hideSelection = true; }, limit: (max: number) => { limit = max; } };
};

test("create, join, publish and handoff use server-assigned monotonic revisions and per-tab IDs", async () => {
	const f = fixture();
	const session = await f.create();
	expect(session).toMatchObject({ mapId: "map-one", participantId: session.leaderId, revision: 1, state });
	expect(session.participants).toEqual([{ id: session.participantId, displayName: "Leader" }]);
	const joined = (await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).data;
	expect(joined.revision).toBe(2);
	expect(joined.participantId).not.toBe(session.participantId);
	const tab = (await f.call(leader, `/${session.id}/join`, { mapId: "map-one" })).data;
	expect(tab.participantId).not.toBe(session.participantId);
	const updated = await f.call(leader, `/${session.id}/state`, { participantId: session.participantId, state: { ...state, camera: { ...state.camera, zoom: 12 } }, expectedRevision: tab.revision, revision: 999, leaderId: joined.participantId });
	expect(updated.data.revision).toBe(4);
	expect(updated.data.leaderId).toBe(session.participantId);
	const handoff = await f.call(leader, `/${session.id}/handoff`, { participantId: session.participantId, targetParticipantId: joined.participantId, expectedRevision: updated.data.revision });
	expect(handoff.data.revision).toBe(5);
	expect(handoff.data.leaderId).toBe(joined.participantId);
	expect(handoff.data.state.camera.zoom).toBe(12);
	expect((await f.call(leader, `/${session.id}/state`, { participantId: session.participantId, state, expectedRevision: handoff.data.revision })).status).toBe(409);
	const next = await f.call(follower, `/${session.id}/state`, { participantId: joined.participantId, state, expectedRevision: handoff.data.revision });
	expect(next.status).toBe(200);
	expect(next.data.revision).toBe(6);
	expect((await f.call(leader, `/${session.id}?participantId=${session.participantId}`, undefined, "GET")).data.state).toEqual(state);
});

test("revision CAS rejects delayed writes after a new update or a round-trip handoff", async () => {
	const f = fixture();
	const session = await f.create();
	const joined = (await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).data;
	const update = (revision: number) => f.call(leader, `/${session.id}/state`, { participantId: session.participantId, expectedRevision: revision, state });
	const [first, second] = await Promise.all([update(joined.revision), update(joined.revision)]);
	expect([first.status, second.status].sort()).toEqual([200, 409]);
	const before = first.data.revision ?? second.data.revision;
	const transfer = (who: CurrentUser, from: string, to: string, expectedRevision: number) => f.call(who, `/${session.id}/handoff`, { participantId: from, targetParticipantId: to, expectedRevision });
	const outgoing = await transfer(leader, session.participantId, joined.participantId, before);
	const returned = await transfer(follower, joined.participantId, session.participantId, outgoing.data.revision);
	expect(returned.status).toBe(200);
	expect((await update(before)).status).toBe(409);
	expect((await transfer(leader, session.participantId, joined.participantId, before)).status).toBe(409);
	expect((await update(returned.data.revision)).status).toBe(200);
});

test("session knowledge is not membership; participant tokens are tied to authenticated users", async () => {
	const f = fixture();
	const session = await f.create();
	for (const action of ["heartbeat", "state", "handoff", "leave"]) {
		expect((await f.call(follower, `/${session.id}/${action}`, { participantId: session.participantId, state, targetParticipantId: session.participantId })).status).toBe(404);
	}
	expect((await f.call(follower, `/${session.id}?participantId=${session.participantId}`, undefined, "GET")).status).toBe(404);
	expect((await f.call(leader, `/${session.id}`, undefined, "GET")).status).toBe(404);
	expect((await f.call(follower, `/${session.id}/join`, { mapId: "another-map" })).status).toBe(404);
	const joined = (await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).data;
	for (const action of ["state", "handoff"]) expect((await f.call(follower, `/${session.id}/${action}`, { participantId: joined.participantId, state, targetParticipantId: session.participantId, expectedRevision: joined.revision })).status).toBe(409);
	expect((await f.call(leader, `/${session.id}/handoff`, { participantId: session.participantId, targetParticipantId: crypto.randomUUID(), expectedRevision: joined.revision })).status).toBe(409);
});

test("map visibility is enforced on creation, join, read, heartbeat and every mutation", async () => {
	const f = fixture();
	expect((await f.call(leader, "", { mapId: "missing", state })).status).toBe(404);
	const session = await f.create();
	f.revoked.add(follower.id);
	expect((await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).status).toBe(404);
	f.revoked.add(leader.id);
	for (const action of ["heartbeat", "state", "handoff", "leave"]) expect((await f.call(leader, `/${session.id}/${action}`, { participantId: session.participantId, state, targetParticipantId: crypto.randomUUID() })).status).toBe(404);
	expect((await f.call(leader, `/${session.id}?participantId=${session.participantId}`, undefined, "GET")).status).toBe(404);
});

test("leader heartbeat preserves a session within grace but cannot revive one at 15 seconds", async () => {
	const f = fixture();
	const session = await f.create();
	f.advance(14_999);
	const heartbeat = await f.call(leader, `/${session.id}/heartbeat`, { participantId: session.participantId });
	expect(heartbeat.status).toBe(200);
	expect(heartbeat.data.revision).toBe(1);
	f.advance(14_999);
	expect((await f.call(leader, `/${session.id}?participantId=${session.participantId}`, undefined, "GET")).status).toBe(200);
	f.advance(1);
	expect((await f.call(leader, `/${session.id}/heartbeat`, { participantId: session.participantId })).status).toBe(404);
	expect((await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).status).toBe(404);
});

test("followers cannot keep a disconnected leader alive, and passive GET never renews a lease", async () => {
	const f = fixture();
	const session = await f.create();
	const joined = (await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).data;
	f.advance(14_999);
	expect((await f.call(follower, `/${session.id}/heartbeat`, { participantId: joined.participantId })).status).toBe(200);
	f.advance(1);
	expect((await f.call(follower, `/${session.id}/heartbeat`, { participantId: joined.participantId })).status).toBe(404);
});

test("expired followers are removed with a revision bump and cannot receive handoff", async () => {
	const f = fixture();
	const session = await f.create();
	const joined = (await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).data;
	f.advance(10_000);
	await f.call(leader, `/${session.id}/heartbeat`, { participantId: session.participantId });
	f.advance(5_000);
	f.sweep();
	const current = await f.call(leader, `/${session.id}/heartbeat`, { participantId: session.participantId });
	expect(current.data.revision).toBe(3);
	expect(current.data.participants).toHaveLength(1);
	expect((await f.call(leader, `/${session.id}/handoff`, { participantId: session.participantId, targetParticipantId: joined.participantId, expectedRevision: current.data.revision })).status).toBe(409);
	expect((await f.call(follower, `/${session.id}/heartbeat`, { participantId: joined.participantId })).status).toBe(404);
	const rejoined = await f.call(follower, `/${session.id}/join`, { mapId: "map-one" });
	expect(rejoined.data.participantId).not.toBe(joined.participantId);
});

test("explicit follower leave preserves the session and explicit leader leave ends it immediately", async () => {
	const f = fixture();
	const session = await f.create();
	const joined = (await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).data;
	expect((await f.call(follower, `/${session.id}/leave`, { participantId: joined.participantId })).status).toBe(204);
	const current = await f.call(leader, `/${session.id}/heartbeat`, { participantId: session.participantId });
	expect(current.data.participants).toHaveLength(1);
	expect(current.data.revision).toBe(3);
	expect((await f.call(leader, `/${session.id}/leave`, { participantId: session.participantId })).status).toBe(204);
	expect((await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).status).toBe(404);
});

test("state validation rejects malformed data atomically, caps payloads, and normalizes longitude", async () => {
	const f = fixture();
	const session = await f.create();
	const badStates = [null, {}, { ...state, camera: { ...state.camera, lon: Number.NaN } }, { ...state, camera: { ...state.camera, lat: 91 } }, { ...state, camera: { ...state.camera, zoom: 100 } }, { ...state, camera: { ...state.camera, bearing: Number.POSITIVE_INFINITY } }, { ...state, camera: { ...state.camera, pitch: -1 } }, { ...state, camera: { ...state.camera, width: 0 } }, { ...state, camera: { ...state.camera, height: 16385 } }, { ...state, cursor: { lon: 0, lat: -91 } }, { ...state, cursor: [] }, { ...state, selection: { type: "Vessel", key: "" } }, { ...state, selection: { type: "Vessel", key: "x".repeat(2049) } }, { ...state, selection: { type: "Vessel", key: "1", sourceId: 12 } }];
	for (const invalidState of badStates) {
		expect((await f.call(leader, `/${session.id}/state`, { participantId: session.participantId, expectedRevision: session.revision, state: invalidState })).status).toBe(400);
	}
	const untouched = (await f.call(leader, `/${session.id}?participantId=${session.participantId}`, undefined, "GET")).data;
	expect(untouched.revision).toBe(1);
	expect(untouched.state).toEqual(state);
	const normalized = await f.call(leader, `/${session.id}/state`, { participantId: session.participantId, expectedRevision: session.revision, state: { camera: { ...state.camera, lon: 541, bearing: -541 }, cursor: { lon: 720, lat: 0 }, ignored: "x" } });
	expect(normalized.data.state).toEqual({ camera: { ...state.camera, lon: -179, bearing: 179 }, cursor: { lon: 0, lat: 0 }, selection: null });
});

test("admission and per-user, per-session and global capacity are bounded; stale sessions are swept", async () => {
	const f = fixture();
	const session = await f.create();
	for (let i = 1; i < 8; i++) await f.create();
	expect((await f.call(leader, "", { mapId: "map-one", state })).status).toBe(429);
	for (let i = 1; i < 32; i++) expect((await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).status).toBe(200);
	expect((await f.call(follower, `/${session.id}/join`, { mapId: "map-one" })).status).toBe(429);
	for (let i = 8; i < 256; i++) await f.create({ ...leader, id: `user-${i}` });
	expect((await f.call(follower, "", { mapId: "map-one", state })).status).toBe(429);
	f.advance(15_000);
	await f.create();
	f.limit(0);
	expect((await f.call(leader, "", { mapId: "map-one", state })).status).toBe(429);
});

test("selection visibility is rechecked and private participant metadata is never returned", async () => {
	const f = fixture();
	const session = await f.create();
	f.hideSelection();
	const read = await f.call(leader, `/${session.id}?participantId=${session.participantId}`, undefined, "GET");
	expect(read.data.state.selection).toBeNull();
	expect(read.data.participants).toEqual([{ id: session.participantId, displayName: "Leader" }]);
	expect(read.response.headers.get("cache-control")).toBe("no-store");
});

test("unknown actions, invalid session IDs, and methods fail without falling through", async () => {
	const f = fixture();
	const session = await f.create();
	expect((await f.call(leader, "", undefined, "GET")).status).toBe(405);
	expect((await f.call(leader, `/${session.id}/heartbeat`, undefined, "GET")).status).toBe(405);
	expect((await f.call(leader, `/${session.id}/unknown`, {})).status).toBe(404);
	expect((await f.call(leader, `/${session.id}/heartbeat/extra`, {})).status).toBe(404);
	expect((await f.call(leader, "/nonsense/join", {})).status).toBe(404);
});
