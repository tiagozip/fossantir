import { kvGet, kvSet, pg } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { byRid, org } from "../lib/store";
import { json, type Service } from "../router";

type Config = { isExportsEnabled: boolean; enabledMarkings: string[] };
const read = async (rid: string): Promise<Config> => (await kvGet<Config>("repository-exports", rid)) ?? { isExportsEnabled: false, enabledMarkings: [] };
const markingsValid = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");
const service = {
	name: "RepositoryExportsService",
	prefix: "/jemma/api/exports",
	async handle(ctx) {
		const parts = ctx.path.slice(service.prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (ctx.method === "PUT" && parts.length === 1 && parts[0] === "enabled") {
			const body = await ctx.body();
			if (typeof body?.repositoryRid !== "string" || typeof body.isExportsEnabled !== "boolean" || !markingsValid(body.additionalMarkings) || typeof body.enableAdminOrgMarking !== "boolean") return conjureErrorResponse("INVALID_ARGUMENT");
			if (byRid(body.repositoryRid)?.type !== "code-repository") return conjureErrorResponse("NOT_FOUND");
			await assertAccess(body.repositoryRid, WRITE);
			const enabledMarkings = [...new Set([...body.additionalMarkings, ...(body.enableAdminOrgMarking ? [org.rid] : [])])];
			await kvSet("repository-exports", body.repositoryRid, { isExportsEnabled: body.isExportsEnabled, enabledMarkings });
			return new Response(null, { status: 204 });
		}
		const rid = parts[0] === "v2" && parts[1] === "enabled" ? parts[2] : parts[0] === "enabled" ? parts[1] : undefined;
		if (!rid) return undefined;
		if (ctx.method === "GET" && (parts.length === 2 || parts.length === 3 && parts[0] === "v2")) {
			if (byRid(rid)?.type !== "code-repository") return conjureErrorResponse("NOT_FOUND");
			await assertAccess(rid);
			const state = await read(rid);
			return json(parts[0] === "v2" ? state : state.isExportsEnabled);
		}
		if (ctx.method === "PUT" && parts.length === 3 && parts[0] === "enabled" && parts[2] === "markings") {
			const body = await ctx.body();
			if (!markingsValid(body?.enabledMarkings)) return conjureErrorResponse("INVALID_ARGUMENT");
			if (byRid(rid)?.type !== "code-repository") return conjureErrorResponse("NOT_FOUND");
			await assertAccess(rid, WRITE);
			const value = { enabledMarkings: [...new Set(body.enabledMarkings)] };
			await pg`insert into kv (namespace, key, value) values ('repository-exports', ${rid}, ${ { isExportsEnabled: false, ...value } })
				on conflict (namespace, key) do update set value = kv.value || ${value}::jsonb, updated_at = now()`;
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;
export default service;
