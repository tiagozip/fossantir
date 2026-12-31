import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { requireWrite } from "../lib/access";
import { isDataset } from "../lib/store";
import { json, type Service } from "../router";

const namespace = "dataset-metadata";
const stored = await kvGet<Record<string, Record<string, unknown>>>(namespace, "state");
export const datasetMetadata = new Map<string, Record<string, unknown>>(Object.entries(stored ?? {}));
type Revision = { versionId: string; metadata: Record<string, unknown> };
type Event = { offset: number; type: string; datasetRid: string; transactionRid?: string; versionId: string };
const prefix = "/foundry-metadata/api";
const empty = () => new Response(null, { status: 204 });

const currentDatasetMetadata = async (rid: string) => {
	const persisted = (await kvGet<Record<string, Record<string, unknown>>>(namespace, "state"))?.[rid];
	if (persisted) datasetMetadata.set(rid, persisted);
	return persisted ?? datasetMetadata.get(rid) ?? {};
};

export default {
	name: "dataset-metadata",
	prefix: `${prefix}/metadata`,
	async handle({ path, method, url, body }) {
		const rest = path.slice(prefix.length);
		if (method === "GET" && (rest === "/metadata/events" || rest === "/metadata/events/offset")) {
			const events = await kvGet<Event[]>(namespace, "events") ?? [];
			if (rest.endsWith("/offset")) return json(events.at(-1)?.offset ?? 0);
			const offset = Number(url.searchParams.get("pageToken") ?? 0);
			const types = url.searchParams.getAll("types").flatMap(value => value.split(","));
			const filtered = events.filter(event => event.offset > offset && (!types.length || types.includes(event.type)));
			const limit = Math.max(1, Math.min(1000, Number(url.searchParams.get("limit") ?? 100)));
			const values = filtered.slice(0, limit);
			return json({ events: values, nextPageToken: filtered.length > limit ? String(values.at(-1)?.offset) : null });
		}
		const match = rest.match(/^\/metadata\/(v2\/)?datasets\/([^/]+)(?:\/transactions\/([^/]+))?(?:\/(all)|\/namespace\/([^/]+)|\/version\/([^/]+)|\/(namespaces)(\/paged)?)?$/);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[2]);
		if (!isDataset(rid)) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, { status: 404 });
		const txn = match[3] ? decodeURIComponent(match[3]) : undefined;
		const key = txn ? `${rid}@${txn}` : rid;
		const ns = match[5] ? decodeURIComponent(match[5]) : undefined;
		const requested = match[6] ? decodeURIComponent(match[6]) : url.searchParams.get("versionId");
		if (method === "GET") {
			const revisions = (await kvGet<Revision[]>(namespace, `versions:${key}`)) ?? [];
			if (match[4]) return json(revisions.map((revision) => ({ ...revision, datasetRid: rid, transactionRid: txn ?? null })));
			const current = txn ? ((await kvGet<Record<string, unknown>>(namespace, key)) ?? {}) : await currentDatasetMetadata(rid);
			const metadata = requested ? (revisions.find((value) => value.versionId === requested)?.metadata ?? {}) : current;
			return json(ns ? (Object.hasOwn(metadata, ns) ? metadata[ns] : {}) : metadata);
		}
		if (method !== "POST" && method !== "DELETE") return undefined;
		await requireWrite(rid);
		const value = method === "POST" || match[7] ? await body() : undefined;
		if (method === "POST" && (!value || typeof value !== "object" || Array.isArray(value)))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
		const names = match[7] ? (Array.isArray(value) ? value : value?.namespaces) : undefined;
		if (match[7] && !Array.isArray(names))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
		const start = match[8] ? Math.max(0, Number(value?.pageToken ?? url.searchParams.get("pageToken") ?? 0) || 0) : 0;
		const rawSize = match[8] ? Number(value?.pageSize ?? value?.limit ?? url.searchParams.get("pageSize") ?? 0) : 0;
		const pageNames = names ? (rawSize > 0 ? names.slice(start, start + rawSize) : names.slice(start)) : [];
		const nextPageToken = names && rawSize > 0 && start + rawSize < names.length ? String(start + rawSize) : null;
		await migrate();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
			const revisions = (await kvGet<Revision[]>(namespace, `versions:${key}`)) ?? [];
			const state = txn ? undefined : ((await kvGet<Record<string, Record<string, unknown>>>(namespace, "state")) ?? {});
			const current = txn ? ((await kvGet<Record<string, unknown>>(namespace, key)) ?? {}) : (state?.[rid] ?? {});
			const next: Record<string, unknown> = Object.assign(Object.create(null), current);
			if (method === "POST") {
				if (ns) next[ns] = url.searchParams.get("replace") === "true" ? value : { ...((Object.hasOwn(current, ns) ? current[ns] as object : undefined) ?? {}), ...value };
				else {
					if (url.searchParams.get("replace") === "true") for (const name of Object.keys(next)) delete next[name];
					Object.assign(next, value);
				}
			} else if (ns) {
				delete next[ns];
			} else if (match[7]) {
				for (const name of pageNames) delete next[String(name)];
			} else if (requested) {
				const index = revisions.findIndex((revision) => revision.versionId === requested);
				if (index < 0) return empty();
				revisions.splice(index, 1);
				const latest = revisions.at(-1)?.metadata ?? {};
				for (const name of Object.keys(next)) delete next[name];
				Object.assign(next, latest);
			} else {
				for (const name of Object.keys(next)) delete next[name];
				if (match[4]) revisions.length = 0;
			}
			const versionId = method === "DELETE" && match[6] ? decodeURIComponent(match[6]) : crypto.randomUUID();
			if (!requested && !(method === "DELETE" && match[4])) revisions.push({ versionId, metadata: next });
			if (txn) await kvSet(namespace, key, next);
			else {
				datasetMetadata.set(rid, next);
				await kvSet(namespace, "state", { ...state, [rid]: next });
			}
			await kvSet(namespace, `versions:${key}`, revisions);
			const events = (await kvGet<Event[]>(namespace, "events")) ?? [];
			events.push({
				offset: (events.at(-1)?.offset ?? 0) + 1,
				type: method === "POST" ? "METADATA_UPDATED" : "METADATA_DELETED",
				datasetRid: rid,
				transactionRid: txn,
				versionId,
			});
			await kvSet(namespace, "events", events);
			if (match[8]) return json({ nextPageToken });
			return method === "POST" && !ns ? json({ versionId }) : empty();
		});
	}
} satisfies Service;
