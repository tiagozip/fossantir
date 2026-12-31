import {
	latestStoredLinks,
	appendStorageEvent,
	type StorageEvent,
	storageEvents,
	storageEventsByIds,
} from "../lib/phonograph-storage";
import { operationsForResource, type PrincipalInfo, resolvePrincipal } from "../lib/authz";
import { kvGet, kvSet } from "../db";
import { AccessDeniedError, authorize, deniedResponse, readabilityFor, READ, requireWrite } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { flushObjectEdits } from "../lib/object-changes";
import { invalidateDataset } from "../lib/object-store";
import { flush, linkTypeDefs } from "../lib/store";
import { json, type Ctx } from "../router";
import { applyObjectStorageEdit } from "./objects-writeback";
import { objectTypes, rowsOfAsync } from "./phonograph2-objects";

const ridOf = (type: string, pk: string) =>
	`ri.phonograph2-objects.main.object.${type}.${encodeURIComponent(pk)}`;
const asRecord = (value: unknown): Record<string, any> =>
	value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, any>)
		: {};
const idsOf = (value: unknown, ...names: string[]): unknown[] => {
	if (Array.isArray(value)) return value;
	const record = asRecord(value);
	for (const name of names) if (Array.isArray(record[name])) return record[name];
	return [];
};
const stringId = (value: unknown): string =>
	typeof value === "string" ? value : "";
const typeOfRid = (rid: string) =>
	objectTypes().find((t) => rid.startsWith(`ri.phonograph2-objects.main.object.${t.id}.`));
const pkOf = (rid: string, type: string) =>
	decodeURIComponent(rid.slice(`ri.phonograph2-objects.main.object.${type}.`.length));
const unwrap = (value: unknown): unknown => {
	const item = asRecord(value);
	return typeof item.type === "string" && item.type in item
		? unwrap(item[item.type])
		: value;
};
const resolveLocator = (value: unknown) => {
	const item = asRecord(value);
	const rid = stringId(item.objectRid || item.rid);
	if (rid && typeOfRid(rid)) return rid;
	const loc = asRecord(item.locator ?? item.objectLocator ?? item.idBasedLocator ?? item);
	const type = objectTypes().find((t) => t.id === (loc.typeId ?? loc.objectTypeId) || t.rid === (loc.typeId ?? loc.objectTypeId));
	if (!type) return undefined;
	const keys = asRecord(loc.primaryKey ?? loc.primaryKeyValues);
	const raw = keys[type.primaryKey] ?? keys[`ri.ontology.main.property.${type.id}.${type.primaryKey}`];
	if (raw === undefined || raw === null) return undefined;
	return ridOf(type.id, String(unwrap(raw)));
};

type StorageTarget = Partial<Pick<StorageEvent, "objectRid" | "objectTypeId" | "relationId" | "sourceObjectRid" | "targetObjectRid">>;

const typesOfRids = (...rids: (string | null | undefined)[]) =>
	rids.flatMap((rid) => {
		const type = rid ? typeOfRid(rid) : undefined;
		return type ? [type] : [];
	});

const datasetsOf = (entry: StorageTarget) => {
	const datasets = new Set<string>();
	const add = (type?: { datasetRid: string }) => {
		if (type) datasets.add(type.datasetRid);
	};
	for (const type of typesOfRids(entry.objectRid, entry.sourceObjectRid, entry.targetObjectRid)) add(type);
	if (entry.objectTypeId) add(objectTypes().find((t) => t.id === entry.objectTypeId || t.rid === entry.objectTypeId));
	if (entry.relationId)
		for (const def of linkTypeDefs.filter((d) => d.id === entry.relationId || d.rid === entry.relationId))
			for (const typeId of [def.fromObjectType, def.toObjectType]) add(objectTypes().find((t) => t.id === typeId));
	return [...datasets];
};

const eventAllowed = (principal: PrincipalInfo, datasets: string[], operation: string) => {
	if (principal.disabled) return false;
	if (principal.isAdmin) return true;
	return datasets.length > 0 && datasets.every((dataset) => operationsForResource(dataset, principal, [operation]).includes(operation));
};

const entryReader = async () => {
	const [principal, canRead] = await Promise.all([resolvePrincipal(), readabilityFor()]);
	const verdicts = new Map<string, Promise<boolean>>();
	const allowed = (dataset: string) => {
		const known = verdicts.get(dataset);
		if (known) return known;
		const verdict = authorize(dataset, READ).then((decision) => decision.allowed);
		verdicts.set(dataset, verdict);
		return verdict;
	};
	return async (entry: StorageTarget) => {
		const datasets = datasetsOf(entry);
		return datasets.every(canRead) && (await Promise.all(datasets.map(allowed))).every(Boolean) && eventAllowed(principal, datasets, "compass:view");
	};
};

const readableEntries = async <T extends StorageTarget>(entries: T[]) => {
	const readable = await entryReader();
	const kept: T[] = [];
	for (const entry of entries) if (await readable(entry)) kept.push(entry);
	return kept;
};

const pageParams = (ctx: Ctx) => {
	const offset = Math.max(0, Math.floor(Number(ctx.url.searchParams.get("pagingToken")) || 0));
	const size = Math.min(1000, Math.max(1, Math.floor(Number(ctx.url.searchParams.get("pageSize")) || 100)));
	return { offset, size };
};

const pageEvents = async (ctx: Ctx, filter: { objectRid?: string; objectTypeId?: string; relationId?: string }, reverse = false) => {
	const { offset, size } = pageParams(ctx);
	const readable = await entryReader();
	const rows: StorageEvent[] = [];
	let cursor = offset;
	let nextPageToken: string | null = null;
	while (nextPageToken === null) {
		const found = await storageEvents(filter, cursor, size + 1, reverse);
		for (const row of found) {
			if (await readable(row)) {
				if (rows.length === size) {
					nextPageToken = String(cursor);
					break;
				}
				rows.push(row);
			}
			cursor++;
		}
		if (found.length <= size) break;
	}
	return json({
		events: rows.map((row) => ({
			editLocator: { id: String(row.id) },
			editsVersion: String(row.id),
			attribution: { createdAt: row.createdAt, createdBy: row.createdBy },
			customMetadata: row.customMetadata,
			payload: row.payload,
			objectRid: row.objectRid,
			relationId: row.relationId,
			timestamp: row.createdAt,
		})),
		nextPageToken,
	});
};

const writeEvents = async (items: { locator?: unknown; objectRid?: string; request: unknown; kind?: string }[]) => {
	const prepared = items.map((item) => {
		const request = asRecord(item.request);
		const payload = asRecord(request.payload ?? request);
		const link = asRecord(item.locator ?? request.linkLocator);
		const isLink = Boolean(link.relationId || item.kind === "link");
		const rid = item.objectRid ?? resolveLocator(item.locator ?? request);
		const type = rid ? typeOfRid(rid) : undefined;
		const datasets = datasetsOf({
			objectRid: rid,
			objectTypeId: type?.id,
			relationId: stringId(link.relationId),
			sourceObjectRid: stringId(link.sourceObjectRid),
			targetObjectRid: stringId(link.targetObjectRid),
		});
		return { request, payload, link, isLink, rid, type, datasets };
	});
	await requireWrite(...new Set(prepared.flatMap((item) => item.datasets)));
	const result = [];
	const principal = await resolvePrincipal();
	for (const { request, payload, link, isLink, rid, type, datasets } of prepared) {
		if (!isLink && !rid) {
			result.push({ error: "unknown object locator" });
			continue;
		}
		if (!isLink && !type) {
			result.push({ error: "unknown object type" });
			continue;
		}
		if (isLink && (!link.relationId || !link.sourceObjectRid || !link.targetObjectRid)) {
			result.push({ error: "invalid link locator" });
			continue;
		}
		if (!eventAllowed(principal, datasets, "compass:edit")) {
			result.push({ error: "permission denied" });
			continue;
		}
		const id = await appendStorageEvent({
			kind: isLink ? "link" : "object",
			objectRid: rid,
			objectTypeId: type?.id,
			relationId: stringId(link.relationId),
			sourceObjectRid: stringId(link.sourceObjectRid),
			targetObjectRid: stringId(link.targetObjectRid),
			payload,
			createdBy: currentUser().id,
			customMetadata: asRecord(request.customMetadata),
		});
		if (!isLink && type && rid) {
			const action = stringId(payload.type);
			const kind = action === "objectAdded" ? "create" : action === "objectDeleted" ? "delete" : action === "objectModified" ? "modify" : undefined;
			if (kind) {
				const values = asRecord(asRecord(payload[action]).properties);
				const normalized = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, unwrap(value)]));
				const edit = applyObjectStorageEdit(kind, type, pkOf(rid, type.id), normalized);
				await flushObjectEdits();
				await flush();
				if (edit) invalidateDataset(type.datasetRid);
			}
		}
		result.push({ editLocator: { id: String(id) }, objectRid: rid, id: String(id) });
	}
	return result;
};

type Link = { relationId: string; sourceObjectRid: string; targetObjectRid: string };
const links = async (relationId?: string): Promise<Link[]> => {
	const result: Link[] = [];
	const readable = await entryReader();
	for (const def of linkTypeDefs.filter((d) => !relationId || d.id === relationId || d.rid === relationId)) {
		const from = objectTypes().find((t) => t.id === def.fromObjectType);
		const to = objectTypes().find((t) => t.id === def.toObjectType);
		if (!from || !to) continue;
		if (!(await readable({ relationId: def.id }))) continue;
		const targets = new Map<string, string[]>();
		for (const row of await rowsOfAsync(to)) {
			const key = row[def.toKey];
			if (!key) continue;
			targets.set(key, [...(targets.get(key) ?? []), ridOf(to.id, row[to.primaryKey])]);
		}
		for (const row of await rowsOfAsync(from)) {
			for (const targetObjectRid of targets.get(row[def.fromKey]) ?? [])
				result.push({ relationId: def.id, sourceObjectRid: ridOf(from.id, row[from.primaryKey]), targetObjectRid });
		}
	}
	const stored = await latestStoredLinks(relationId);
	for (const row of stored) {
		if (!row.relationId || !row.sourceObjectRid || !row.targetObjectRid || !(await readable(row))) continue;
		const payload = asRecord(row.payload);
		const index = result.findIndex((link) => link.relationId === row.relationId && link.sourceObjectRid === row.sourceObjectRid && link.targetObjectRid === row.targetObjectRid);
		if (index >= 0) result.splice(index, 1);
		if (payload.type !== "linkDeleted" && !("linkDeleted" in payload))
			result.push({ relationId: row.relationId, sourceObjectRid: row.sourceObjectRid, targetObjectRid: row.targetObjectRid });
	}
	return result;
};

const linkPage = (entries: Link[], offset: number, size: number) => ({
	links: entries.slice(offset, offset + size),
	nextPageToken: offset + size < entries.length ? String(offset + size) : null,
});

export const handleStorage = async (ctx: Ctx, rest: string): Promise<Response | undefined> => {
	const { method, body } = ctx;
	const parts = rest.split("/").filter(Boolean).map(decodeURIComponent);
	if (parts[0] !== "storage") return undefined;
	if (parts[1] === "edits") {
		if (method === "POST" && rest === "/storage/edits/events/getEditPayloadsByEditLocators") {
			const ids = idsOf(await body(), "editLocators").map((v) => Number(asRecord(v).id ?? v)).filter(Number.isSafeInteger);
			const visible = await readableEntries(await storageEventsByIds(ids));
			return json(Object.fromEntries(visible.map((row) => [String(row.id), row.payload])));
		}
		if (method === "GET" && (parts[2] === "events" || parts[2] === "reverseEvents")) {
			const filter = parts[3] === "objects" ? { objectRid: parts[4] } : parts[3] === "objecttypes" ? { objectTypeId: parts[4] } : parts[3] === "linkTypes" ? { relationId: parts[4] } : {};
			return pageEvents(ctx, filter, parts[2] === "reverseEvents");
		}
		if (method === "POST" && (parts[2] === "events" || parts[2] === "bulk")) {
			const input = await body();
			const isBulk = parts[2] === "bulk";
			const values = isBulk ? idsOf(input, "events", "requests") : [input];
			const items = values.map((value) => {
				const item = asRecord(value);
				if (parts.includes("linkLocator")) return { locator: item.linkLocator ?? item.locator, request: item, kind: "link" };
				if (parts.includes("objectOrLinkLocatorPrivileged")) return { locator: item.linkLocator ?? item.locator ?? item.objectLocator, request: item.request ?? item, kind: item.linkLocator ? "link" : "object" };
				return {
					locator: item.locator ?? item.objectLocator ?? item,
					objectRid: parts[3] === "objects" ? parts[4] : item.objectRid,
					request: item.request ?? item,
				};
			});
			try {
				const results = await writeEvents(items);
				return json(isBulk ? results : results[0] ?? {});
			} catch (error) {
				if (isBulk || !(error instanceof AccessDeniedError)) throw error;
				const denied = deniedResponse(error.decision);
				return json({ ...await denied.json(), error: "permission denied" }, denied.status);
			}
		}
		return undefined;
	}
	if (parts[1] !== "load") return undefined;
	if (method === "GET" && parts[2] === "objects" && parts[4] === "relations" && parts[6] === "links") {
		const { offset, size } = pageParams(ctx);
		const entries = (await links(parts[5])).filter((link) => link.sourceObjectRid === parts[3] || link.targetObjectRid === parts[3]);
		return json(linkPage(entries, offset, size));
	}
	if (method !== "POST") return undefined;
	if (parts[2] === "bulk" && parts[3] === "links") {
		const queries = idsOf(await body(), "requests", "links");
		const all = await links();
		return json(queries.map((query) => {
			const q = asRecord(query);
			return linkPage(all.filter((link) => (!q.relationId || link.relationId === q.relationId) && (!q.objectRid || link.sourceObjectRid === q.objectRid || link.targetObjectRid === q.objectRid)), 0, Math.min(1000, Math.max(1, Number(q.pageSize) || 100)));
		}));
	}
	if (parts[2] !== "links") return undefined;
	const raw = await body();
	const input = asRecord(raw);
	const next = parts[3]?.endsWith("NextScroll") || parts[3] === "nextScroll";
	if (next && typeof input.scrollId === "string" && input.scrollId.startsWith("scroll:")) {
		const saved = await kvGet<{ entries: Link[]; offset: number; size: number }>("phonograph-link-scroll", input.scrollId);
		if (!saved) return json({ errorCode: "NOT_FOUND", errorName: "Phonograph:ScrollNotFound" }, 404);
		const entries = await readableEntries(saved.entries.slice(saved.offset));
		const page = { ...linkPage(entries, 0, saved.size), nextPageToken: entries.length > saved.size ? String(saved.offset + saved.size) : null };
		const following = page.nextPageToken ? `scroll:${crypto.randomUUID()}` : null;
		if (following) await kvSet("phonograph-link-scroll", following, { entries: [...saved.entries.slice(0, saved.offset), ...entries], offset: saved.offset + saved.size, size: saved.size });
		return json({ ...page, scrollId: following });
	}
	const all = await links(input.relationId);
	if (parts[3] === "presence") {
		const queries = idsOf(raw, "links", "linkLocators");
		return json(queries.map((q) => {
			const locator = asRecord(asRecord(q).linkLocator ?? q);
			return all.some((link) => link.relationId === locator.relationId && link.sourceObjectRid === locator.sourceObjectRid && link.targetObjectRid === locator.targetObjectRid);
		}));
	}
	const selected = idsOf(input, "objectRids", "objectLocators", "objects").map((v) => stringId(v) || resolveLocator(v)).filter(Boolean);
	const byObject = /^object(?:Rids|Locators)/.test(parts[3] ?? "");
	const matching = all.filter((link) => (!byObject && !selected.length) || selected.includes(link.sourceObjectRid) || selected.includes(link.targetObjectRid));
	const offset = Math.max(0, Math.floor(Number(next ? input.scrollId ?? input.pagingToken : 0) || 0));
	const size = Math.min(1000, Math.max(1, Number(input.pageSize) || 100));
	const scrollId = offset + size < matching.length ? `scroll:${crypto.randomUUID()}` : null;
	if (scrollId) await kvSet("phonograph-link-scroll", scrollId, { entries: matching, offset: offset + size, size });
	return json({ ...linkPage(matching, offset, size), scrollId });
};
