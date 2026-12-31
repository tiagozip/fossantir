import { kvGet } from "../db";
import { authorize, organizationsOf, READ } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentArray, persistentMap } from "../lib/persistent-state";
import { json, type Ctx, type Service } from "../router";
import { allActionTypes } from "./objects-writeback";

const { values: events, save: saveEvents } = await persistentArray<Record<string, unknown>>("ontology-usage", "events");
const { map: settings, save: saveSettings } = await persistentMap<string, Record<string, unknown>>("ontology-usage", "settings");
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const entityId = (value: unknown): string => {
	if (typeof value === "string") return value;
	const object = record(value);
	const inner = typeof object.type === "string" ? object[object.type] ?? object : object;
	if (typeof inner === "string") return inner;
	const item = record(inner);
	return String(item.objectTypeRid ?? item.linkType ?? item.rid ?? "");
};
const readableEntities = async (ids: string[]) => {
	const allowed = new Set<string>();
	for (const id of new Set(ids)) if (id && (await authorize(id, READ)).allowed) allowed.add(id);
	return allowed;
};
const eventEntity = (event: Record<string, unknown>) => entityId(event.ontologyEntity ?? event.ontologyEntityIdentifier ?? event.objectTypeRid);
const select = (body: Record<string, unknown>, readable: Set<string>) => {
	const identifiers = record(body.ontologyEntityIdentifiers);
	const requested = Array.isArray(identifiers[identifiers.type as string]) ? identifiers[identifiers.type as string] as unknown[] : [];
	const byId = requested.map(entityId);
	const start = typeof body.startDay === "string" ? body.startDay : "";
	const end = typeof body.endDay === "string" ? body.endDay : "9999";
	const filtered = events.filter((event) => {
		if (!readable.has(eventEntity(event))) return false;
		const date = String(event.day ?? event.timestamp ?? "").slice(0, 10);
		return (!byId.length || byId.includes(entityId(event.ontologyEntity ?? event.ontologyEntityIdentifier ?? event.objectTypeRid))) && date >= start && date <= end && (!Array.isArray(body.usageTypes) || body.usageTypes.includes(event.usageType)) && (!Array.isArray(body.userIds) || !body.userIds.length || body.userIds.includes(event.userId)) && (!Array.isArray(body.userAgents) || !body.userAgents.length || body.userAgents.includes(event.userAgent));
	});
	return { filtered, byId };
};
const summarize = (entries: Record<string, unknown>[]) => {
	const usageByType: Record<string, number> = {};
	const users = new Set<string>();
	const usagePerDay: Record<string, number> = {};
	for (const entry of entries) {
		const type = String(entry.usageType ?? "READ");
		const count = Number(entry.count ?? 1);
		usageByType[type] = (usageByType[type] ?? 0) + count;
		users.add(String(entry.userId ?? ""));
		const day = String(entry.day ?? entry.timestamp ?? "").slice(0, 10);
		usagePerDay[day] = (usagePerDay[day] ?? 0) + count;
	}
	return { usageByType, uniqueUsersCount: users.size, usagePerDay };
};
const handle = async (ctx: Ctx) => {
	const path = ctx.path.replace(/^.*?\/usage/, "/usage");
	const allowed = ["/usage/reportUsageMetadata", "/usage/search", "/usage/search/getUsage", "/usage/search/getUsageV2", "/usage/search/getDeprecationUsage", "/usage/getSettings/user", "/usage/checkActionTypeProvenanceStatus"];
	const organization = /^\/usage\/(getSettings|setSettings)\/organization\/([^/]+)$/.exec(path);
	if (!organization && !allowed.includes(path)) return undefined;
	const body = record(await ctx.body());
	if (path === "/usage/reportUsageMetadata" && ctx.method === "POST") {
		const entries = Array.isArray(body.events) ? body.events : Array.isArray(body.usageMetadata) ? body.usageMetadata : [body];
		if (entries.some((raw) => { const event = record(raw); return !entityId(event.ontologyEntity ?? event.ontologyEntityIdentifier ?? event.objectTypeRid) || !Number.isFinite(Number(event.count ?? 1)) || Number(event.count ?? 1) < 0; })) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		for (const raw of entries) {
			const event = record(raw);
			events.push({ ...event, userId: event.userId ?? currentUser().id, day: event.day ?? new Date().toISOString().slice(0, 10) });
		}
		await saveEvents();
		return json({});
	}
	if (path === "/usage/getSettings/user" && ctx.method === "POST") {
		const inherited = organizationsOf(currentUser().id).map((rid) => settings.get(`organization:${rid}`)).filter((value) => value !== undefined);
		return json(settings.get(`user:${currentUser().id}`) ?? { enabled: inherited.length ? inherited.some((value) => value?.enabled === true) : events.length > 0 });
	}
	if (organization) {
		const organizationRid = decodeURIComponent(organization[2]);
		const key = `organization:${organizationRid}`;
		const user = currentUser();
		if (!user.isAdmin && !organizationsOf(user.id).includes(organizationRid)) return permissionDenied();
		if (organization[1] === "getSettings" && ctx.method === "POST") return json(settings.get(key) ?? { enabled: events.length > 0 });
		if (organization[1] === "setSettings" && ctx.method === "POST") {
			if (!user.isAdmin) return permissionDenied();
			settings.set(key, body);
			await saveSettings();
			return json(body);
		}
	}
	if (path === "/usage/checkActionTypeProvenanceStatus" && ctx.method === "POST") {
		const rids = Array.isArray(body.actionTypeRids) ? body.actionTypeRids : [];
		const stored = await kvGet<{ actionTypes: Record<string, unknown> }>("fossantir", "ontology-changes");
		const actions = allActionTypes();
		const provenanceStatusByActionType = Object.fromEntries(rids.map((rid) => {
			const action = record(stored?.actionTypes[String(rid)] ?? actions.find((item) => item.metadata.rid === rid));
			const rules = record(record(action.actionTypeLogic).logic).rules;
			const functions = Array.isArray(rules) && rules.some((rule) => ["functionRule", "batchedFunctionRule"].includes(String(record(rule).type)));
			return [String(rid), { type: !Object.keys(action).length ? "unknown" : functions ? "noIncorrectProvenanceRecorded" : "noFunctionRules" }];
		}));
		return json({ provenanceStatusByActionType });
	}
	if (!["PUT"].includes(ctx.method)) return undefined;
	const readable = await readableEntities(events.map(eventEntity));
	if (path === "/usage/search/getUsageV2") {
		const { filtered, byId } = select(body, readable);
		return json({ topUsageByObjectType: Object.fromEntries([...new Set([...byId, ...filtered.map((event) => entityId(event.ontologyEntity ?? event.objectTypeRid))])].filter(Boolean).map((id) => [id, summarize(filtered.filter((event) => entityId(event.ontologyEntity ?? event.objectTypeRid) === id))])) });
	}
	const entity = entityId(body.ontologyEntity ?? body.ontologyEntityIdentifier);
	const { filtered } = select(body, readable);
	const relevant = entity ? filtered.filter((event) => entityId(event.ontologyEntity ?? event.ontologyEntityIdentifier ?? event.objectTypeRid) === entity) : filtered;
	const counts = summarize(relevant);
	if (path === "/usage/search/getDeprecationUsage") {
		const usageByEndpointStatus: Record<string, number> = {};
		for (const event of relevant) {
			if (Array.isArray(body.endpointStatus) && !body.endpointStatus.includes(event.endpointStatus)) continue;
			if (Array.isArray(body.backends) && body.backends.length && !body.backends.includes(event.backend)) continue;
			const key = String(event.endpointStatus ?? "UNKNOWN");
			usageByEndpointStatus[key] = (usageByEndpointStatus[key] ?? 0) + Number(event.count ?? 1);
		}
		return json({ usageByEndpointStatus });
	}
	if (path === "/usage/search") {
		const selected = relevant.filter((event) => !Array.isArray(body.actionTypeRids) || !body.actionTypeRids.length || body.actionTypeRids.includes(event.actionTypeRid));
		return json({ actionTypeUsage: selected, totalResults: selected.length });
	}
	const group = (field: string) => Object.fromEntries([...new Set(relevant.map((event) => String(event[field] ?? "")))].map((key) => [key, summarize(relevant.filter((event) => String(event[field] ?? "") === key))]));
	return json({ ...counts, usageOverall: Object.values(counts.usageByType).reduce((a, b) => a + b, 0), topUsageByUser: group("userId"), topUsageByUserAgent: group("userAgent"), latestUsageEventIndexed: relevant.at(-1)?.timestamp ?? null });
};
export default { name: "experimental-ontology-usage", prefix: "/ai-fde/api/usage", handle } satisfies Service;
export const ontologyUsage = { name: "ontology-experimental-usage", prefix: "/ontology-metadata/api/usage", handle } satisfies Service;
