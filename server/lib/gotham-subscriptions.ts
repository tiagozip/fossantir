import { pg } from "../db";
import { json } from "../router";
import { objectTypes } from "../services/phonograph2-objects";
import { authorize, READ } from "./access";
import { asCurrent, getUser } from "./accounts";
import { thumbnailSource } from "./gotham-inbox-thumbnail";
import type { CurrentUser } from "./current-user";
import { changedProperties, type ObjectEdit, onObjectEdit, onObjectEditQueued } from "./object-changes";

type Entry = Record<string, unknown>;
type Point = [number, number];
export type Subscription = {
	alertType: "object" | "search" | "geofence";
	title: string;
	enabled: boolean;
	objectType?: string;
	primaryKey?: string;
	query?: string;
	polygon?: Point[];
	transition?: "enter" | "exit" | "both";
};

const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Gotham:InvalidSubscription" }, 400);
const point = (raw: unknown): raw is Point => Array.isArray(raw) && raw.length === 2 && raw.every((n) => typeof n === "number" && Number.isFinite(n)) && Math.abs(raw[0]) <= 180 && Math.abs(raw[1]) <= 90;

export const subscriptionInput = async (input: Entry, me: CurrentUser): Promise<Subscription | Response> => {
	const { alertType, objectType, primaryKey, query, polygon, transition = "both", enabled = true } = input;
	if (!["object", "search", "geofence"].includes(String(alertType)) || typeof enabled !== "boolean") return invalid();
	if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 200) return invalid();
	if (alertType !== "geofence" || objectType !== undefined) {
		const type = objectTypes().find((t) => t.id === objectType);
		if (!type) return invalid();
		if (!(await authorize(type.datasetRid, READ, me)).allowed) return json({ errorCode: "PERMISSION_DENIED", errorName: "Gotham:SubscriptionAccessDenied" }, 403);
	}
	const base = { alertType, title: input.title.trim(), enabled, ...(objectType ? { objectType: String(objectType) } : {}) } as Subscription;
	if (alertType === "object") return typeof primaryKey === "string" && primaryKey.length > 0 && primaryKey.length <= 2048 ? { ...base, primaryKey } : invalid();
	if (alertType === "search") return typeof query === "string" && query.trim().length > 0 && query.length <= 1000 ? { ...base, query: query.trim() } : invalid();
	if (!Array.isArray(polygon) || polygon.length < 3 || polygon.length > 500 || !polygon.every(point) || !["enter", "exit", "both"].includes(String(transition))) return invalid();
	const area = polygon.reduce((sum, p, i) => { const next = polygon[(i + 1) % polygon.length]; return sum + p[0] * next[1] - next[0] * p[1]; }, 0);
	if (Math.abs(area) < 1e-12) return invalid();
	return { ...base, polygon, transition: transition as Subscription["transition"] };
};

const inside = (row: Record<string, string> | null, polygon: Point[]) => {
	if (!row) return false;
	const lat = row.lat ?? row.latitude;
	const lon = row.lon ?? row.longitude;
	if (lat == null || lon == null || lat === "" || lon === "") return false;
	const x = Number(lon);
	const y = Number(lat);
	if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
	let contained = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const [xi, yi] = polygon[i];
		const [xj, yj] = polygon[j];
		if (Math.abs((x - xi) * (yj - yi) - (y - yi) * (xj - xi)) < 1e-10 && x >= Math.min(xi, xj) && x <= Math.max(xi, xj) && y >= Math.min(yi, yj) && y <= Math.max(yi, yj)) return true;
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) contained = !contained;
	}
	return contained;
};

const hit = (s: Subscription, edit: ObjectEdit) => {
	if (!s.enabled || s.objectType && s.objectType !== edit.typeId) return undefined;
	if (s.alertType === "object") return s.primaryKey === edit.primaryKey && changedProperties(edit).length ? edit.kind : undefined;
	if (s.alertType === "search") {
		const matches = (row: ObjectEdit["after"]) => row && Object.values(row).some((value) => String(value).toLowerCase().includes((s.query ?? "").toLowerCase()));
		return !matches(edit.before) && matches(edit.after) ? "match" : undefined;
	}
	const before = inside(edit.before, s.polygon ?? []);
	const after = inside(edit.after, s.polygon ?? []);
	if (before === after) return undefined;
	const transition = after ? "enter" : "exit";
	return s.transition === "both" || s.transition === transition ? transition : undefined;
};

const events = new WeakMap<ObjectEdit, { id: string; at: string }>();
onObjectEditQueued((edit) => events.set(edit, { id: crypto.randomUUID(), at: new Date().toISOString() }));

export const evaluateSubscriptions = async (edit: ObjectEdit) => {
	const event = events.get(edit) ?? { id: crypto.randomUUID(), at: new Date().toISOString() };
	events.set(edit, event);
	const type = objectTypes().find((t) => t.id === edit.typeId);
	if (!type) return;
	const subscriptions = await pg`select id, data, created_by from gotham_items where kind = 'subscriptions' and date_trunc('milliseconds', created_at) <= ${event.at}::timestamptz` as { id: string; data: Subscription; created_by: string }[];
	for (const subscription of subscriptions) {
		const transition = hit(subscription.data, edit);
		if (!transition) continue;
		const user = await getUser(subscription.created_by);
		if (user?.status !== "active" || !(await authorize(type.datasetRid, READ, asCurrent(user))).allowed) continue;
		const { alertType, title } = subscription.data;
		const key = `subscription:${subscription.id}:${event.id}`;
		const label = String((edit.after ?? edit.before)?.[type.titleProperty ?? type.primaryKey] ?? edit.primaryKey);
		const detail =
			alertType === "geofence"
				? `${label} ${transition === "enter" ? "entered" : "exited"} ${title}`
				: alertType === "search"
					? `${label} now matches “${subscription.data.query}”`
					: `${label}: ${edit.kind === "delete" ? "deleted" : `${changedProperties(edit).join(", ")} changed`}`;
		const thumbnail = alertType === "object" ? await thumbnailSource(edit.after ?? edit.before, user.id) : undefined;
		const data = { key, subscriptionId: subscription.id, alertType, transition, title: label, detail, from: title, feed: title, app: alertType === "geofence" ? "Gaia" : "Dossier", at: event.at, href: `/workspace/${alertType === "geofence" ? "gaiaHomeApp" : "dossier"}?${new URLSearchParams({ object: `${edit.typeId}/${edit.primaryKey}` })}`, object: { type: edit.typeId, pk: edit.primaryKey }, before: edit.before, after: edit.after, ...(thumbnail ? { thumbnail: { property: thumbnail.property } } : {}) };
		await pg`insert into gotham_items (kind, id, data, created_by, updated_by) values ('inboxmessages', ${key}, ${data}, ${user.id}, ${user.id}) on conflict do nothing`;
	}
};

onObjectEdit(async (edit) => {
	try {
		await evaluateSubscriptions(edit);
	} catch (error) {
		console.error("[gotham-subscriptions] evaluation failed", error);
	}
});
