import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { flatten } from "./connector-rest";
import type { ConnectorKind, ConnectorKindId, Row } from "./connectors";
import type { WebhookProvider } from "./saas-engine";

export const HOOK_PREFIX = "/fossantir/hooks";
export const MAX_BODY_BYTES = 1_000_000;
const TOLERANCE_SECONDS = 300;

export type Listener = {
	id: string;
	name: string;
	provider: WebhookProvider;
	secretRef: string;
	signatureHeader?: string;
	maxEvents: number;
	createdAt: string;
	received: number;
	rejected: number;
	lastReceivedAt: string | null;
};

export type HookEvent = {
	seq: number;
	deliveryId: string;
	type: string;
	receivedAt: string;
	payload: unknown;
};

type Headers = { get: (name: string) => string | null };

type Verification = { ok: boolean; reason?: string };

const safeEqual = (left: string, right: string) => {
	const a = Buffer.from(left);
	const b = Buffer.from(right);
	return a.length === b.length && timingSafeEqual(a, b);
};

const hmacHex = (secret: string, data: string) =>
	createHmac("sha256", secret).update(data).digest("hex");

const hmacB64 = (secret: string, data: string) =>
	createHmac("sha256", secret).update(data).digest("base64");

const fresh = (seconds: number, now: number) =>
	Number.isFinite(seconds) && Math.abs(now / 1000 - seconds) <= TOLERANCE_SECONDS;

const stripPrefix = (value: string) => value.replace(/^sha256=/, "");

export const verifySignature = (
	provider: WebhookProvider,
	input: {
		headers: Headers;
		raw: string;
		secret: string;
		now?: number;
		method?: string;
		uri?: string;
		signatureHeader?: string;
	},
): Verification => {
	const { headers, raw, secret } = input;
	const now = input.now ?? Date.now();
	if (!secret) return { ok: false, reason: "no secret configured" };
	const bad = (reason: string): Verification => ({ ok: false, reason });
	switch (provider) {
		case "github": {
			const sig = headers.get("x-hub-signature-256");
			if (!sig) return bad("missing signature");
			return safeEqual(stripPrefix(sig), hmacHex(secret, raw)) ? { ok: true } : bad("signature mismatch");
		}
		case "jira": {
			const sig = headers.get("x-hub-signature");
			if (!sig) return bad("missing signature");
			return safeEqual(stripPrefix(sig), hmacHex(secret, raw)) ? { ok: true } : bad("signature mismatch");
		}
		case "gitlab": {
			const token = headers.get("x-gitlab-token");
			if (!token) return bad("missing token");
			return safeEqual(token, secret) ? { ok: true } : bad("token mismatch");
		}
		case "token": {
			const token = headers.get(input.signatureHeader ?? "x-webhook-token");
			if (!token) return bad("missing token");
			return safeEqual(token, secret) ? { ok: true } : bad("token mismatch");
		}
		case "stripe": {
			const header = headers.get("stripe-signature");
			if (!header) return bad("missing signature");
			const parts = Object.fromEntries(
				header.split(",").map((p) => {
					const i = p.indexOf("=");
					return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
				}),
			);
			const t = Number(parts.t);
			if (!fresh(t, now)) return bad("timestamp outside tolerance");
			const expected = hmacHex(secret, `${parts.t}.${raw}`);
			const candidates = header
				.split(",")
				.map((p) => p.trim())
				.filter((p) => p.startsWith("v1="))
				.map((p) => p.slice(3));
			return candidates.some((c) => safeEqual(c, expected)) ? { ok: true } : bad("signature mismatch");
		}
		case "shopify": {
			const sig = headers.get("x-shopify-hmac-sha256");
			if (!sig) return bad("missing signature");
			return safeEqual(sig, hmacB64(secret, raw)) ? { ok: true } : bad("signature mismatch");
		}
		case "slack": {
			const sig = headers.get("x-slack-signature");
			const ts = Number(headers.get("x-slack-request-timestamp"));
			if (!sig) return bad("missing signature");
			if (!fresh(ts, now)) return bad("timestamp outside tolerance");
			return safeEqual(sig, `v0=${hmacHex(secret, `v0:${ts}:${raw}`)}`) ? { ok: true } : bad("signature mismatch");
		}
		case "zendesk": {
			const sig = headers.get("x-zendesk-webhook-signature");
			const ts = headers.get("x-zendesk-webhook-signature-timestamp");
			if (!sig || !ts) return bad("missing signature");
			return safeEqual(sig, hmacB64(secret, `${ts}${raw}`)) ? { ok: true } : bad("signature mismatch");
		}
		case "hubspot": {
			const v3 = headers.get("x-hubspot-signature-v3");
			if (v3) {
				const ts = headers.get("x-hubspot-request-timestamp") ?? "";
				if (!fresh(Number(ts) / 1000, now)) return bad("timestamp outside tolerance");
				const source = `${input.method ?? "POST"}${input.uri ?? ""}${raw}${ts}`;
				return safeEqual(v3, hmacB64(secret, source)) ? { ok: true } : bad("signature mismatch");
			}
			const v1 = headers.get("x-hubspot-signature");
			if (!v1) return bad("missing signature");
			const expected = createHash("sha256").update(`${secret}${raw}`).digest("hex");
			return safeEqual(v1, expected) ? { ok: true } : bad("signature mismatch");
		}
		case "hmac-sha256": {
			const sig = headers.get(input.signatureHeader ?? "x-signature-256") ?? headers.get("x-signature");
			if (!sig) return bad("missing signature");
			return safeEqual(stripPrefix(sig), hmacHex(secret, raw)) ? { ok: true } : bad("signature mismatch");
		}
		default:
			return bad("unknown provider");
	}
};

type Meta = { deliveryId: string; type: string; challenge?: string };

const str = (value: unknown) =>
	typeof value === "string" ? value : typeof value === "number" ? String(value) : "";

const obj = (value: unknown) =>
	typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

export const describeDelivery = (
	provider: WebhookProvider,
	headers: Headers,
	payload: unknown,
): Meta => {
	const body = obj(payload);
	switch (provider) {
		case "github":
			return { deliveryId: headers.get("x-github-delivery") ?? "", type: headers.get("x-github-event") ?? "" };
		case "gitlab":
			return { deliveryId: headers.get("x-gitlab-event-uuid") ?? "", type: headers.get("x-gitlab-event") ?? str(body.object_kind) };
		case "stripe":
			return { deliveryId: str(body.id), type: str(body.type) };
		case "shopify":
			return { deliveryId: headers.get("x-shopify-webhook-id") ?? "", type: headers.get("x-shopify-topic") ?? "" };
		case "slack":
			return {
				deliveryId: str(body.event_id),
				type: str(obj(body.event).type) || str(body.type),
				challenge: body.type === "url_verification" ? str(body.challenge) : undefined,
			};
		case "jira":
			return { deliveryId: headers.get("x-atlassian-webhook-identifier") ?? "", type: str(body.webhookEvent) };
		case "zendesk":
			return { deliveryId: headers.get("x-zendesk-webhook-id") ?? "", type: headers.get("x-zendesk-webhook-event") ?? str(body.type) };
		case "hubspot":
			return { deliveryId: headers.get("x-hubspot-event-id") ?? "", type: str(body.subscriptionType) };
		default:
			return { deliveryId: headers.get("x-delivery-id") ?? str(body.id), type: headers.get("x-event-type") ?? str(body.type) };
	}
};

const listeners = new Map<string, Listener>();
const events = new Map<string, HookEvent[]>();
const seen = new Map<string, Set<string>>();
let loaded: Promise<void> | undefined;
let writes: Promise<unknown> = Promise.resolve();

const queue = (fn: () => Promise<unknown>) => {
	writes = writes.then(fn).catch((error) => console.error("[saas-hooks] write failed", error));
	return writes;
};

export const ready = () => {
	loaded ??= (async () => {
		const stored = await kvGet<Listener[]>("saas-hooks", "listeners");
		listeners.clear();
		for (const l of stored ?? []) listeners.set(l.id, l);
	})();
	return loaded;
};

export const flushHooks = () => writes;

export const resetHooks = () => {
	listeners.clear();
	events.clear();
	seen.clear();
	loaded = undefined;
};

const saveListeners = () => queue(() => kvSet("saas-hooks", "listeners", [...listeners.values()]));

const eventsOf = async (id: string) => {
	let list = events.get(id);
	if (!list) {
		list = (await kvGet<HookEvent[]>("saas-hook-events", id)) ?? [];
		events.set(id, list);
		seen.set(id, new Set(list.map((e) => e.deliveryId).filter(Boolean)));
	}
	return list;
};

export const listListeners = async () => {
	await ready();
	return [...listeners.values()];
};

export const getListener = async (id: string) => {
	await ready();
	return listeners.get(id);
};

export const createListener = async (input: {
	name: string;
	provider: WebhookProvider;
	secretRef: string;
	signatureHeader?: string;
	maxEvents?: number;
}) => {
	await ready();
	const listener: Listener = {
		id: randomBytes(12).toString("hex"),
		name: input.name,
		provider: input.provider,
		secretRef: input.secretRef,
		signatureHeader: input.signatureHeader,
		maxEvents: Math.min(Math.max(1, input.maxEvents ?? 5000), 100_000),
		createdAt: new Date().toISOString(),
		received: 0,
		rejected: 0,
		lastReceivedAt: null,
	};
	listeners.set(listener.id, listener);
	await saveListeners();
	return listener;
};

export const deleteListener = async (id: string) => {
	await ready();
	const existed = listeners.delete(id);
	events.delete(id);
	seen.delete(id);
	if (existed) {
		await saveListeners();
		await queue(() => kvSet("saas-hook-events", id, []));
	}
	return existed;
};

export const listEvents = async (id: string, limit = 100) => {
	const list = await eventsOf(id);
	return list.slice(-limit);
};

export type DeliveryResult =
	| { status: 200; body: Record<string, unknown> }
	| { status: 400 | 401 | 404 | 413; body: { error: string } };

export const receiveDelivery = async (
	id: string,
	input: {
		headers: Headers;
		raw: string;
		secret: string;
		method?: string;
		uri?: string;
	},
): Promise<DeliveryResult> => {
	await ready();
	const listener = listeners.get(id);
	if (!listener) return { status: 404, body: { error: "unknown listener" } };
	if (Buffer.byteLength(input.raw) > MAX_BODY_BYTES) return { status: 413, body: { error: "body too large" } };
	const verified = verifySignature(listener.provider, {
		...input,
		signatureHeader: listener.signatureHeader,
	});
	if (!verified.ok) {
		listener.rejected++;
		return { status: 401, body: { error: verified.reason ?? "unauthorized" } };
	}
	let payload: unknown;
	try {
		payload = JSON.parse(input.raw);
	} catch {
		const form = Object.fromEntries(new URLSearchParams(input.raw));
		payload = Object.keys(form).length ? form : undefined;
	}
	if (payload === undefined) {
		listener.rejected++;
		return { status: 400, body: { error: "body is not json" } };
	}
	const meta = describeDelivery(listener.provider, input.headers, payload);
	if (meta.challenge !== undefined) return { status: 200, body: { challenge: meta.challenge } };
	const list = await eventsOf(id);
	const ids = seen.get(id) ?? new Set<string>();
	seen.set(id, ids);
	if (meta.deliveryId && ids.has(meta.deliveryId))
		return { status: 200, body: { ok: true, duplicate: true } };
	const seq = (list[list.length - 1]?.seq ?? 0) + 1;
	list.push({
		seq,
		deliveryId: meta.deliveryId,
		type: meta.type,
		receivedAt: new Date().toISOString(),
		payload,
	});
	if (meta.deliveryId) ids.add(meta.deliveryId);
	while (list.length > listener.maxEvents) {
		const dropped = list.shift();
		if (dropped?.deliveryId) ids.delete(dropped.deliveryId);
	}
	listener.received++;
	listener.lastReceivedAt = new Date().toISOString();
	await saveListeners();
	await queue(() => kvSet("saas-hook-events", id, list));
	return { status: 200, body: { ok: true, seq } };
};

export const eventRows = (list: HookEvent[]): Row[] =>
	list.map((e) => {
		const flat = flatten(e.payload, "_");
		const row: Row = {
			seq: e.seq,
			delivery_id: e.deliveryId || null,
			event_type: e.type || null,
			received_at: e.receivedAt,
		};
		for (const [k, v] of Object.entries(flat)) row[`payload_${k}`] = v;
		return row;
	});

export const webhookEventsKind: ConnectorKind = {
	id: "webhook-events" as ConnectorKindId,
	name: "Webhook events",
	description: "materialize the events received by a webhook listener into a dataset",
	configFields: [
		{ key: "listenerId", label: "Listener id", required: true },
		{ key: "eventType", label: "Only this event type", required: false },
	],
	pull: async (config) => {
		const id = typeof config.listenerId === "string" ? config.listenerId : "";
		if (!id) throw new Error("config.listenerId is required");
		const listener = await getListener(id);
		if (!listener) throw new Error(`unknown listener ${id}`);
		const only = typeof config.eventType === "string" ? config.eventType : "";
		const list = await eventsOf(id);
		return eventRows(only ? list.filter((e) => e.type === only) : list);
	},
};
