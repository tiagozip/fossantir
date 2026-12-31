import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { isComposingKey } from "./gaia-drawing";

export type GaiaFollowState = {
	camera: { lon: number; lat: number; zoom: number; bearing: number; pitch: number; width: number; height: number };
	cursor: { lon: number; lat: number } | null;
	selection: { type: string; key: string; sourceId?: string } | null;
};

export type FollowState = GaiaFollowState;

export type GaiaFollowSession = {
	id: string;
	mapId: string;
	participantId: string;
	revision: number;
	leaderId: string;
	participants: { id: string; displayName: string }[];
	state: GaiaFollowState;
};

type FollowStatus = {
	session: GaiaFollowSession | undefined;
	busy: boolean;
	error: string | undefined;
	reconnecting: boolean;
};

const empty: FollowStatus = { session: undefined, busy: false, error: undefined, reconnecting: false };
const base = "/gotham/api/gaia/follow-along";
const pollMs = 1_000;
const visibleFollowerPollMs = 250;
const throttleMs = 120;
const graceMs = 15_000;
const pathFor = (id: string, action: string) => `/${encodeURIComponent(id)}/${action}`;

export class GaiaFollowHttpError extends Error {
	constructor(readonly status: number, readonly errorName?: string) {
		super(`Follow Along request failed (${status}).`);
	}
}

type Post = (path: string, body: object, signal?: AbortSignal, keepalive?: boolean) => Promise<GaiaFollowSession | undefined>;
const post: Post = async (path, body, signal, keepalive) => {
	const response = await fetch(`${base}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
		cache: "no-store",
		signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(4_000)]) : AbortSignal.timeout(4_000),
		keepalive,
	});
	if (!response.ok) {
		const detail = response.status === 409 ? await response.json().catch(() => undefined) : undefined;
		throw new GaiaFollowHttpError(response.status, detail?.errorName);
	}
	return response.status === 204 ? undefined : response.json();
};

const clock = { now: () => performance.now(), schedule: (fn: () => void, delay: number) => {
	const timer = setTimeout(fn, delay);
	return () => clearTimeout(timer);
} };

type FollowOptions = {
	mapId: string | undefined;
	onCamera?: (snapshot: GaiaFollowState, session: GaiaFollowSession) => void;
};

export const createGaiaFollow = (
	{ mapId, onCamera }: FollowOptions,
	onStatus: (status: FollowStatus) => void,
	transport: Post = post,
	time = clock,
	visible = true,
) => {
	let status = empty;
	let generation = 0;
	let disposed = false;
	let running: AbortController | undefined;
	let stopWake: (() => void) | undefined;
	let stopExpiry: (() => void) | undefined;
	let pollAt = 0;
	let lastPoll = 0;
	let sendAt = 0;
	let pending: GaiaFollowState | undefined;
	let target: string | undefined;
	let retriedHandoff = false;
	let applied: string | undefined;

	const update = (patch: Partial<FollowStatus>) => {
		status = { ...status, ...patch };
		if (!disposed) onStatus(status);
	};
	const leaveRemote = ({ id, participantId }: GaiaFollowSession) =>
		transport(pathFor(id, "leave"), { participantId }, undefined, true).then(() => undefined, () => undefined);
	const end = (error?: string) => {
		generation++;
		stopWake?.();
		stopExpiry?.();
		running?.abort();
		running = undefined;
		pending = undefined;
		target = undefined;
		applied = undefined;
		const leaving = status.session ? leaveRemote(status.session) : Promise.resolve();
		update({ ...empty, error });
		return leaving;
	};
	const expire = () => end("Follow Along disconnected. Start or join a session to reconnect.");
	const renew = () => {
		stopExpiry?.();
		stopExpiry = time.schedule(expire, graceMs);
	};
	const leader = (session?: GaiaFollowSession) => session !== undefined && session.leaderId === session.participantId;
	const interval = (session?: GaiaFollowSession) => session && visible && !leader(session) ? visibleFollowerPollMs : pollMs;
	const adopt = (session: GaiaFollowSession) => {
		const previous = status.session;
		if (previous && (session.revision < previous.revision || (session.revision === previous.revision && Boolean(session.state.selection) === Boolean(previous.state.selection)))) {
			if (status.reconnecting) update({ reconnecting: false });
			return;
		}
		const priorCamera = previous?.state.camera;
		const camera = session.state.camera;
		if (priorCamera && priorCamera.lon === camera.lon && priorCamera.lat === camera.lat && priorCamera.zoom === camera.zoom && priorCamera.bearing === camera.bearing && priorCamera.pitch === camera.pitch && priorCamera.width === camera.width && priorCamera.height === camera.height) {
			session = { ...session, state: { ...session.state, camera: priorCamera } };
		}
		const lostQueuedHandoff = target !== undefined && (!leader(session) || !session.participants.some((p) => p.id === target));
		if (!leader(session)) pending = undefined;
		if (lostQueuedHandoff) target = undefined;
		const leadershipChanged = previous && previous.leaderId !== session.leaderId;
		update({ session, reconnecting: false, ...(lostQueuedHandoff ? { busy: false } : {}), ...(leadershipChanged ? { error: undefined } : lostQueuedHandoff ? { error: "The selected participant is no longer following." } : {}) });
		if (leader(session)) {
			applied = undefined;
			return;
		}
		const key = JSON.stringify([session.leaderId, session.state]);
		if (applied === key) return;
		applied = key;
		onCamera?.(session.state, session);
	};

	const wake = () => {
		stopWake?.();
		if (!status.session || running) return;
		const at = status.reconnecting ? pollAt : Math.min(pollAt, pending ? sendAt : target ? time.now() : Number.POSITIVE_INFINITY);
		stopWake = time.schedule(() => void run(), Math.max(0, at - time.now()));
	};
	const run = async () => {
		const { session } = status;
		if (!session || running) return;
		const now = time.now();
		const handoff = status.reconnecting || pending ? undefined : target;
		const snapshot = !handoff && !status.reconnecting && now < pollAt && now >= sendAt ? pending : undefined;
		if (!handoff && !snapshot && now < pollAt) return wake();
		const controller = new AbortController();
		const current = generation;
		running = controller;
		if (handoff) target = undefined;
		if (snapshot) {
			pending = undefined;
			sendAt = now + throttleMs;
		}
		const action = handoff ? "handoff" : snapshot ? "state" : "heartbeat";
		const { participantId, revision: expectedRevision } = session;
		const body = handoff ? { participantId, targetParticipantId: handoff, expectedRevision } : snapshot ? { participantId, state: snapshot, expectedRevision } : { participantId };
		try {
			const next = await transport(pathFor(session.id, action), body, controller.signal);
			if (generation !== current) return;
			if (!next) throw new Error("Missing Follow Along session");
			const authoritative = next.revision >= session.revision ? next : session;
			if (action === "heartbeat" || action === "handoff" || authoritative.leaderId !== session.leaderId) {
				lastPoll = time.now();
				pollAt = lastPoll + interval(authoritative);
			}
			renew();
			adopt(next);
		} catch (error) {
			if (generation !== current) return;
			const code = error instanceof GaiaFollowHttpError ? error.status : 0;
			if (code === 401 || code === 403 || code === 404) {
				expire();
				return;
			}
			if (code === 409 && snapshot) {
				pending ??= snapshot;
				pollAt = time.now();
			} else if (code === 409 && handoff) {
				pollAt = time.now();
				if (!retriedHandoff && error instanceof GaiaFollowHttpError && error.errorName === "Gotham:FollowAlongStaleRevision") {
					retriedHandoff = true;
					target = handoff;
					update({ reconnecting: true });
				} else {
					update({ error: "Could not hand off control. Try again after Follow Along refreshes." });
				}
			} else if (code >= 400 && code < 500 && code !== 429) {
				if (snapshot) {
					pending = target = undefined;
					update({ busy: false });
				}
				if (action !== "heartbeat") pollAt = time.now();
				else pollAt = time.now() + pollMs;
				update({ error: handoff ? "Could not hand off control." : snapshot ? "Could not share the map view." : "Could not refresh Follow Along." });
			} else {
				if (snapshot) pending ??= snapshot;
				pollAt = time.now() + pollMs;
				update({ reconnecting: true, ...(handoff ? { error: "Could not confirm the handoff." } : {}) });
			}
		} finally {
			if (generation === current) {
				running = undefined;
				if (handoff && !target) update({ busy: false });
				wake();
			}
		}
	};

	const connect = async (path: string, body: object, error: string) => {
		if (!mapId || disposed || status.session || status.busy) return;
		const current = ++generation;
		update({ ...empty, busy: true });
		try {
			const session = await transport(path, body);
			if (!session) throw new Error("Missing Follow Along session");
			if (generation !== current) {
				await leaveRemote(session);
				return;
			}
			lastPoll = time.now();
			pollAt = lastPoll + interval(session);
			sendAt = 0;
			renew();
			adopt(session);
			wake();
		} catch {
			if (generation === current) update({ error });
		} finally {
			if (generation === current) update({ busy: false });
		}
	};

	return {
		start: (state: GaiaFollowState) => connect("", { mapId, state }, "Could not start Follow Along."),
		join: (code: string) => {
			const id = code.trim();
			if (id) return connect(pathFor(id, "join"), { mapId }, "Could not join Follow Along. Check the session code and map.");
		},
		publish: (state: GaiaFollowState) => {
			if (!leader(status.session) || status.busy) return;
			pending = state;
			sendAt = Math.max(sendAt, time.now());
			wake();
		},
		handoff: (participantId: string) => {
			if (!status.session || !leader(status.session) || status.busy || status.reconnecting || participantId === status.session.participantId || !status.session.participants.some((p) => p.id === participantId)) return;
			target = participantId;
			retriedHandoff = false;
			update({ busy: true, error: undefined });
			wake();
		},
		setVisible: (value: boolean) => {
			visible = value;
			if (!status.session || leader(status.session) || status.reconnecting) return;
			pollAt = lastPoll + interval(status.session);
			wake();
		},
		leave: () => end(),
		dispose: () => {
			disposed = true;
			void end();
		},
	};
};

export const useGaiaFollow = ({ mapId, onCamera }: FollowOptions) => {
	const [status, setStatus] = useState<FollowStatus>(empty);
	const live = useRef(onCamera);
	const controller = useRef<ReturnType<typeof createGaiaFollow>>();
	useLayoutEffect(() => {
		live.current = onCamera;
	});
	useLayoutEffect(() => {
		const follow = createGaiaFollow({ mapId, onCamera: (snapshot, session) => live.current?.(snapshot, session) }, setStatus, post, clock, !document.hidden);
		controller.current = follow;
		setStatus(empty);
		const exit = () => void follow.leave();
		const visibility = () => follow.setVisible(!document.hidden);
		window.addEventListener("pagehide", exit);
		document.addEventListener("visibilitychange", visibility);
		return () => {
			window.removeEventListener("pagehide", exit);
			document.removeEventListener("visibilitychange", visibility);
			controller.current = undefined;
			follow.dispose();
		};
	}, [mapId]);
	const current = status.session && status.session.mapId !== mapId ? empty : status;
	const actions = useMemo(() => ({
		start: (state: GaiaFollowState) => controller.current?.start(state),
		join: (code: string) => controller.current?.join(code),
		publish: (state: GaiaFollowState) => controller.current?.publish(state),
		leave: () => controller.current?.leave(),
		handoff: (id: string) => controller.current?.handoff(id),
	}), []);
	return { ...current, ...actions, isLeader: current.session !== undefined && current.session.leaderId === current.session.participantId };
};

export const GaiaFollowControls = ({ follow, getCamera }: { follow: ReturnType<typeof useGaiaFollow>; getCamera: () => GaiaFollowState }) => {
	const [code, setCode] = useState("");
	const [recipient, setRecipient] = useState("");
	const { session, busy, reconnecting, error, isLeader } = follow;
	const startButton = useRef<HTMLButtonElement>(null);
	const leaveButton = useRef<HTMLButtonElement>(null);
	const phase = session ? isLeader ? "leader" : "follower" : "idle";
	const previous = useRef(phase);
	useLayoutEffect(() => {
		if (previous.current !== phase && document.activeElement === document.body) (phase === "idle" ? startButton : leaveButton).current?.focus();
		previous.current = phase;
	}, [phase]);
	const name = session?.participants.find((p) => p.id === session.leaderId)?.displayName;
	const peers = session?.participants.filter((p) => p.id !== session.participantId) ?? [];
	const target = peers.some((p) => p.id === recipient) ? recipient : "";
	return (
		<section className="gaia-follow" aria-label="Follow Along">
			{session ? (
				<>
					<output>{reconnecting ? "Reconnecting to Follow Along…" : isLeader ? "Leading" : `Following ${name ?? "the leader"}`}</output>
					{isLeader && <input aria-label="Share session code" readOnly value={session.id} onFocus={(event) => event.currentTarget.select()} />}
					{isLeader && peers.length > 0 && (
						<>
							<select aria-label="Hand off to" disabled={busy || reconnecting} value={target} onChange={(event) => setRecipient(event.target.value)}>
								<option value="">Choose participant</option>
								{peers.map(({ id, displayName }) => <option key={id} value={id}>{displayName}</option>)}
							</select>
							<button type="button" disabled={!target || busy || reconnecting} onClick={() => follow.handoff(target)}>Hand off</button>
						</>
					)}
					<button ref={leaveButton} type="button" onClick={() => void follow.leave()}>Leave Follow Along</button>
				</>
			) : (
				<>
					<button ref={startButton} type="button" disabled={busy} onClick={() => void follow.start(getCamera())}>Start Follow Along</button>
					<input aria-label="Session code" placeholder="Session code" value={code} disabled={busy} onChange={(event) => setCode(event.target.value)} onKeyDown={(event) => {
						if (event.key === "Enter" && !isComposingKey(event.nativeEvent) && code.trim()) {
							event.preventDefault();
							void follow.join(code);
						}
					}} />
					<button type="button" disabled={busy || !code.trim()} onClick={() => void follow.join(code)}>Join</button>
				</>
			)}
			{error && <span role="alert">{error}</span>}
		</section>
	);
};
