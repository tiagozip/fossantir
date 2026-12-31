import { kvGet, kvSet, pg, transaction } from "../db";
import { requireWrite } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import type { Ctx } from "../router";

type Metadata = Record<string, unknown>;
const record = (value: unknown): value is Metadata => !!value && typeof value === "object" && !Array.isArray(value);
const indexNamespace = "compass-search-metadata";
const historyNamespace = "compass-search-text-history";
const lock = (namespace: string, key: string) => pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${key}))`;

export const handleSearchIndex = async (ctx: Ctx) => {
	const rest = ctx.path.slice("/compass/api".length);
	if (ctx.method !== "POST") return undefined;
	if (rest === "/searchTextHistory") {
		const input = await ctx.body();
		const value = typeof input === "string" ? input : input?.searchText ?? input?.text;
		const text = typeof value === "string" ? value.trim() : "";
		if (!text) return invalidArgument();
		const key = currentUser().id;
		await transaction(async () => {
			await lock(historyNamespace, key);
			const history = (await kvGet<{ text: string; timestamp: string }[]>(historyNamespace, key)) ?? [];
			await kvSet(historyNamespace, key, [{ text, timestamp: new Date().toISOString() }, ...history.filter((entry) => entry.text !== text)].slice(0, 100));
		});
		return new Response(null, { status: 204 });
	}
	const item = /^\/search\/([^/]+)\/([^/]+)$/.exec(rest);
	const batch = /^\/batch\/search\/([^/]+)$/.exec(rest);
	if (!item && !batch) return undefined;
	const input = await ctx.body();
	const bucket = decodeURIComponent(item?.[2] ?? batch?.[1] ?? "");
	const entries = item ? [[decodeURIComponent(item[1]), input] as const] : record(input) ? Object.entries(record(input.metadatas) ? input.metadatas : input) : [];
	if (!entries.length || entries.some(([rid, metadata]) => !rid || !record(metadata))) return invalidArgument();
	if (entries.some(([rid]) => !byRid(rid))) return resourceNotFound("Compass:NotFound");
	await requireWrite(...entries.map(([rid]) => rid));
	await transaction(async () => {
		for (const [rid, metadata] of entries.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
			await lock(indexNamespace, rid);
			const existing = (await kvGet<Record<string, Metadata>>(indexNamespace, rid)) ?? {};
			await kvSet(indexNamespace, rid, { ...existing, [bucket]: metadata });
		}
	});
	return new Response(null, { status: 204 });
};

export const indexedMatches = async (text: string) => {
	if (!text) return new Set<string>();
	const rows = await pg`select key from kv where namespace = ${indexNamespace} and lower(value::text) like ${`%${text.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`}`;
	return new Set(rows.map((row) => String(row.key)));
};
