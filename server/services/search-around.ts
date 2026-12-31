import { kvGet, kvSet, transaction } from "../db";
import { endpointNotFound } from "../lib/conjure";
import { byRid, now, resources } from "../lib/store";
import { currentUser } from "../lib/current-user";
import { type Ctx, json } from "../router";
import { SEARCH_AROUND_STORE, searchAroundAt } from "./opus-search-arounds";

type Saved = {
	searchAroundRid: string;
	name: string;
	parentFolderRid: string;
	searchAround: Record<string, unknown>;
	version: number;
};
const namespace = SEARCH_AROUND_STORE;
const load = async (rid: string) => {
	const edited = await kvGet<Saved>(namespace, rid);
	if (edited) return edited;
	const { generation: _, ...created } = searchAroundAt(rid) ?? {};
	return "searchAroundRid" in created ? (created as Saved) : undefined;
};
const view = (saved: Saved, v2: boolean) =>
	v2
		? { type: "searchAroundV2", searchAroundV2: { ...saved.searchAround, searchAroundRid: saved.searchAroundRid, version: saved.version } }
		: { ...saved.searchAround, searchAroundRid: saved.searchAroundRid };
const missing = (rid: string) =>
	json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { searchAroundRid: rid } }, { status: 404 });

export const handleSearchAround = async (ctx: Ctx) => {
	const rest = ctx.path.slice("/ai-fde/api".length);
	if (!rest.startsWith("/search-around")) return undefined;
	const v2 = rest.startsWith("/search-around/v2");
	const base = v2 ? "/search-around/v2" : "/search-around";
	const tail = rest.slice(base.length);
	const body = ctx.method === "GET" ? {} : await ctx.body();
	if (tail === "/searchArounds" && ctx.method === "POST") {
		const rids: string[] = Array.isArray(body?.searchAroundRids) ? body.searchAroundRids : [];
		const entries = await Promise.all(rids.map(async (rid) => [rid, await load(rid)] as const));
		return json({ searchArounds: Object.fromEntries(entries.filter(([, value]) => value).map(([rid, value]) => [rid, view(value as Saved, v2)])) });
	}
	if (!tail && ctx.method === "POST") {
		if (!body?.searchAround || typeof body.searchAround !== "object" || Array.isArray(body.searchAround))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message: "searchAround required" } }, { status: 400 });
		const parent = byRid(String(body.parentFolderRid ?? ""));
		if (!parent || !["compass-folder", "compass-project"].includes(parent.type)) return missing(String(body.parentFolderRid ?? ""));
		const rid = `ri.vertex.main.search-around.${crypto.randomUUID()}`;
		const saved: Saved = {
			searchAroundRid: rid,
			name: String(body.name ?? "Untitled search around"),
			parentFolderRid: parent.rid,
			searchAround: body.searchAround,
			version: 1,
		};
		await kvSet(namespace, rid, saved);
		const stamp = now();
		resources.push({ rid, name: saved.name, type: v2 ? "vertex-search-around-v2" : "vertex-search-around", parent: saved.parentFolderRid, createdBy: currentUser().id, createdAt: stamp, updatedAt: stamp });
		return json(rid);
	}
	const match = /^\/([^/]+)(?:\/(duplicate|[^/]+))?$/.exec(tail);
	if (!match) return endpointNotFound("SearchAroundService", ctx.method, ctx.path);
	const rid = decodeURIComponent(match[1]);
	const saved = await load(rid);
	if (!saved) return missing(rid);
	if (match[2] === "duplicate" && ctx.method === "POST") {
		const parent = byRid(String(body?.parentFolderRid ?? saved.parentFolderRid));
		if (!parent || !["compass-folder", "compass-project"].includes(parent.type)) return missing(String(body?.parentFolderRid ?? saved.parentFolderRid));
		const newRid = `ri.vertex.main.search-around.${crypto.randomUUID()}`;
		const copy: Saved = { ...saved, searchAroundRid: newRid, name: String(body?.name ?? `${saved.name} (copy)`), parentFolderRid: parent.rid, version: 1 };
		await kvSet(namespace, newRid, copy);
		const stamp = now();
		resources.push({ rid: newRid, name: copy.name, type: v2 ? "vertex-search-around-v2" : "vertex-search-around", parent: copy.parentFolderRid, createdBy: currentUser().id, createdAt: stamp, updatedAt: stamp });
		return json(newRid);
	}
	if (match[2] && v2 && ctx.method === "GET") {
		const version = Number(match[2]);
		const historical = await kvGet<Saved>(`${namespace}-history`, `${rid}:${version}`);
		return version === saved.version ? json(view(saved, true)) : historical ? json(view(historical, true)) : missing(rid);
	}
	if (match[2]) return endpointNotFound("SearchAroundService", ctx.method, ctx.path);
	if (ctx.method === "GET") return json(view(saved, v2));
	if (ctx.method === "PUT") {
		if (!body?.searchAround || typeof body.searchAround !== "object" || Array.isArray(body.searchAround))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message: "searchAround required" } }, { status: 400 });
		const updated = { ...saved, searchAround: body.searchAround, version: saved.version + 1 };
		await transaction(async () => {
			await kvSet(`${namespace}-history`, `${rid}:${saved.version}`, saved);
			await kvSet(namespace, rid, updated);
		});
		const resource = byRid(rid);
		if (resource) resource.updatedAt = now();
		return json(view(updated, v2));
	}
	return endpointNotFound("SearchAroundService", ctx.method, ctx.path);
};
