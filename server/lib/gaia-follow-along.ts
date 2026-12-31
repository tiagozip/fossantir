import { json } from "../router";
import type { CurrentUser } from "./current-user";
import { pruneLeases } from "./gotham-presence";

const base = "/gotham/api/gaia/follow-along";
const graceMs = 15_000;
const maxSessions = 256;
const maxParticipants = 32;
const maxLedSessions = 8;

type Point = { lon: number; lat: number };
type Camera = Point & { zoom: number; bearing: number; pitch: number; width: number; height: number };
type Selection = { type: string; key: string; sourceId?: string };
type State = { camera: Camera; cursor: Point | null; selection: Selection | null };
type Participant = { id: string; userId: string; displayName: string; seenAt: number };
type Session = { id: string; mapId: string; leaderId: string; participants: Map<string, Participant>; revision: number; state: State };

type Access = {
	canReadMap: (mapId: string) => Promise<boolean>;
	canReadSelection: (selection: Selection) => Promise<boolean>;
	limitAdmission: () => Response | undefined;
};

const headers = { "cache-control": "no-store" };
const error = (status: number, errorCode: string, name: string) => json({ errorCode, errorName: `Gotham:${name}`, parameters: {} }, { status, headers });
const invalid = () => error(400, "INVALID_ARGUMENT", "InvalidFollowAlongInput");
const missing = () => error(404, "NOT_FOUND", "FollowAlongNotFound");
const conflict = (name: string) => error(409, "CONFLICT", name);
const atCapacity = () => error(429, "TOO_MANY_REQUESTS", "FollowAlongCapacity");

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max && value.trim().length > 0 && !value.includes("\0");
const numberIn = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const wrap = (degrees: number) => degrees >= -180 && degrees <= 180 ? degrees : (((degrees + 180) % 360 + 360) % 360) - 180;

const point = ({ lon, lat }: Record<string, unknown>): Point | undefined => {
	if (typeof lon !== "number" || !Number.isFinite(lon) || !numberIn(lat, -90, 90)) return undefined;
	return { lon: wrap(lon), lat };
};

const cleanState = (value: unknown): State | undefined => {
	const input = record(value);
	const camera = record(input.camera);
	const center = point(camera);
	const { zoom, bearing, pitch, width, height } = camera;
	if (!center || !numberIn(zoom, -2, 24) || typeof bearing !== "number" || !Number.isFinite(bearing) || !numberIn(pitch, 0, 85) || !numberIn(width, 1, 16384) || !numberIn(height, 1, 16384)) return undefined;
	const cursor = input.cursor == null ? null : point(record(input.cursor));
	if (cursor === undefined) return undefined;
	let selection: Selection | null = null;
	if (input.selection != null) {
		const { type, key, sourceId } = record(input.selection);
		if (!text(type, 256) || !text(key, 2048) || (sourceId !== undefined && !text(sourceId, 512))) return undefined;
		selection = { type, key, ...(sourceId !== undefined ? { sourceId } : {}) };
	}
	return { camera: { ...center, zoom, bearing: wrap(bearing), pitch, width, height }, cursor, selection };
};

export const createFollowAlong = (clock = Date.now) => {
	const sessions = new Map<string, Session>();
	const prune = (session: Session, now: number) => {
		const leader = session.participants.get(session.leaderId);
		if (!leader || now - leader.seenAt >= graceMs) {
			sessions.delete(session.id);
			return false;
		}
		session.revision += pruneLeases(session.participants, (member) => now - member.seenAt >= graceMs);
		return true;
	};
	const sweep = () => {
		const now = clock();
		for (const session of sessions.values()) prune(session, now);
	};
	const add = (session: Session, me: CurrentUser, now: number) => {
		const id = crypto.randomUUID();
		session.participants.set(id, { id, userId: me.id, displayName: me.displayName || me.username, seenAt: now });
		session.revision++;
		return id;
	};
	const snapshot = async ({ id, mapId, leaderId, state, revision, participants }: Session, participantId: string, access: Access) => {
		const roster = [...participants.values()].map(({ id, displayName }) => ({ id, displayName }));
		const selection = state.selection && await access.canReadSelection(state.selection) ? state.selection : null;
		return json({ id, mapId, participantId, revision, leaderId, participants: roster, state: { ...state, selection } }, { headers });
	};

	const handle = async (me: CurrentUser, path: string, method: string, url: URL, body: () => Promise<unknown>, access: Access) => {
		if (path !== base && !path.startsWith(`${base}/`)) return undefined;
		const [sessionId, action, ...extra] = path === base ? [] : path.slice(base.length + 1).split("/");
		if (sessionId !== undefined && (!uuid(sessionId) || extra.length || (action !== undefined && !["join", "heartbeat", "state", "handoff", "leave"].includes(action)))) return missing();
		if (method !== (sessionId && !action ? "GET" : "POST")) return error(405, "INVALID_ARGUMENT", "MethodNotAllowed");
		const input = method === "POST" ? record(await body()) : {};
		if (!sessionId) {
			const { mapId } = input;
			const state = cleanState(input.state);
			if (!text(mapId, 512) || !state) return invalid();
			const limited = access.limitAdmission();
			if (limited) return limited;
			if (!(await access.canReadMap(mapId))) return missing();
			sweep();
			if (sessions.size >= maxSessions) return atCapacity();
			let led = 0;
			for (const session of sessions.values()) if (session.participants.get(session.leaderId)?.userId === me.id) led++;
			if (led >= maxLedSessions) return atCapacity();
			const session: Session = { id: crypto.randomUUID(), mapId, leaderId: "", state, revision: 0, participants: new Map() };
			session.leaderId = add(session, me, clock());
			sessions.set(session.id, session);
			return snapshot(session, session.leaderId, access);
		}
		const session = sessions.get(sessionId);
		if (!session || (action === "join" && input.mapId !== session.mapId)) return missing();
		const participantId = method === "GET" ? url.searchParams.get("participantId") : input.participantId;
		if (action === "join") {
			const limited = access.limitAdmission();
			if (limited) return limited;
		} else if (!uuid(participantId) || session.participants.get(participantId)?.userId !== me.id) return missing();
		if (!(await access.canReadMap(session.mapId))) return missing();
		const now = clock();
		if (sessions.get(sessionId) !== session || !prune(session, now)) return missing();
		if (action === "join") {
			if (session.participants.size >= maxParticipants) return atCapacity();
			return snapshot(session, add(session, me, now), access);
		}
		const member = uuid(participantId) ? session.participants.get(participantId) : undefined;
		if (!member || member.userId !== me.id) return missing();
		if (action === "leave") {
			if (member.id === session.leaderId) sessions.delete(session.id);
			else {
				session.participants.delete(member.id);
				session.revision++;
			}
			return new Response(null, { status: 204, headers });
		}
		if (action === "state" || action === "handoff") {
			if (!numberIn(input.expectedRevision, 1, Number.MAX_SAFE_INTEGER) || !Number.isInteger(input.expectedRevision)) return invalid();
			if (session.leaderId !== member.id) return conflict("FollowAlongNotLeader");
			if (input.expectedRevision !== session.revision) return conflict("FollowAlongStaleRevision");
			if (action === "state") {
				const state = cleanState(input.state);
				if (!state) return invalid();
				session.state = state;
			} else {
				const target = input.targetParticipantId;
				if (!uuid(target) || target === member.id || !session.participants.has(target)) return conflict("FollowAlongInvalidHandoff");
				session.leaderId = target;
			}
			session.revision++;
		}
		if (action) member.seenAt = now;
		return snapshot(session, member.id, access);
	};
	return { handle, sweep };
};

const sessions = createFollowAlong(() => performance.now());
setInterval(sessions.sweep, graceMs).unref();
export const followAlongApi = sessions.handle;
