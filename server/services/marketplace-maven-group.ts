import { migrate, pg } from "../db";
import { assertAccess, claimOf, READ, WRITE } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { editable, getMarketplaces } from "./marketplace-stores";

const prefix = "/marketplace/api";
const failure = (type: string) => ({ type: "failure", failure: { type, [type]: {} } });
const validate = async (rid: string, group: unknown) => {
	if (typeof group !== "string" || !/^[a-zA-Z_][\w-]*(\.[a-zA-Z_][\w-]*)+$/.test(group))
		return failure("groupMalformed");
	const used = await pg`select marketplace_rid from marketplace_maven_groups where maven_group = ${group} and marketplace_rid <> ${rid}`;
	return used.length ? failure("groupAlreadyUsed") : { type: "success", success: {} };
};

export default {
	name: "marketplaceMavenGroupService",
	prefix,
	async handle(ctx) {
		const path = ctx.path.slice(prefix.length);
		if (!path.startsWith("/marketplace-maven-group/")) return undefined;
		await migrate();
		if (path === "/marketplace-maven-group/marketplace-rid-for-maven-group" && ctx.method === "POST") {
			const body = await ctx.body();
			const group = typeof body === "string" ? body : body?.mavenGroup;
			if (typeof group !== "string") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const rows = await pg`select marketplace_rid from marketplace_maven_groups where maven_group = ${group}`;
			return json(rows[0]?.marketplace_rid ?? null);
		}
		const match = path.match(/^\/marketplace-maven-group\/([^/]+)\/maven-group(\/validate)?$/);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		const store = (await getMarketplaces()).find((entry) => entry.marketplaceRid === rid);
		const setting = ctx.method === "PUT" && !match[2];
		if (store?.parentRid) await assertAccess(store.parentRid, setting ? WRITE : READ);
		else if (setting && !(store ? await editable(store) : currentUser().isAdmin || claimOf(rid)?.createdBy === currentUser().id)) return permissionDenied();
		if (ctx.method === "GET" && !match[2]) {
			const rows = await pg`select maven_group from marketplace_maven_groups where marketplace_rid = ${rid}`;
			return json({ mavenGroup: rows[0]?.maven_group });
		}
		if ((ctx.method === "POST" && match[2]) || (ctx.method === "PUT" && !match[2])) {
			const body = await ctx.body();
			const result = await validate(rid, body?.mavenGroup);
			if (ctx.method === "POST") return json(result);
			if (result.type === "failure") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: result }, 400);
			try {
				await pg`insert into marketplace_maven_groups values (${rid}, ${body.mavenGroup}) on conflict (marketplace_rid) do update set maven_group = excluded.maven_group`;
			} catch (error) {
				const postgresError = error as { code?: string; errno?: string };
				if (postgresError.code !== "23505" && postgresError.errno !== "23505") throw error;
				return json({ errorCode: "CONFLICT", errorName: "Default:Conflict" }, 409);
			}
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;
