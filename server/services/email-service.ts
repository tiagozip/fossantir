import { kvGet, migrate, pg } from "../db";
import { actsForOrganization } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

type SentinelRule = { id: string; value: unknown };

const prefix = "/email-service/api";
const ruleNamespace = "email-service:sentinel";

export const suppressEmail = async (organizationRid: string, emailAddress: string) => {
	await migrate();
	await pg`insert into kv (namespace, key, value) values ('email-service:suppression', ${organizationRid}, ${[emailAddress]})
		on conflict (namespace, key) do update set value = case
			when kv.value ? ${emailAddress} then kv.value
			else kv.value || excluded.value end, updated_at = now()`;
};

export default {
	name: "email-service",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.path === prefix) return json({});
		const path = ctx.path.slice(prefix.length);
		if (/^\/(suppression|sentinel)(?:\/|$)/.test(path) && !currentUser().isAdmin) return permissionDenied();

		const scoped = path.match(/^\/(?:suppression|sentinel)\/([^/]+)/);
		if (scoped && !actsForOrganization(decodeURIComponent(scoped[1]))) return permissionDenied();

		const suppression = /^\/suppression\/([^/]+)$/.exec(path);
		if (suppression && ctx.method === "GET") {
			const orgRid = decodeURIComponent(suppression[1]);
			const entries = (await kvGet<string[]>("email-service:suppression", orgRid)) ?? [];
			const offset = Math.max(0, Number(ctx.url.searchParams.get("pageToken")) || 0);
			const size = Math.max(1, Math.min(100, Number(ctx.url.searchParams.get("pageSize")) || 50));
			return json({ response: entries.slice(offset, offset + size), nextPageToken: offset + size < entries.length ? String(offset + size) : null });
		}

		const legacy = /^\/suppression\/([^/]+)\/([^/]+)$/.exec(path);
		const org = suppression ?? legacy;
		if (org && ctx.method === "DELETE") {
			const orgRid = decodeURIComponent(org[1]);
			const email = legacy ? decodeURIComponent(legacy[2]) : ctx.url.searchParams.get("emailAddress");
			if (!email) return invalidArgument();
			await migrate();
			await pg`update kv set value = value - ${email}::text, updated_at = now()
				where namespace = 'email-service:suppression' and key = ${orgRid}`;
			return new Response(null, { status: 204 });
		}

		const sentinel = path.match(/^\/sentinel\/([^/]+)(?:\/([^/]+))?$/);
		if (sentinel && ctx.method === "GET" && !sentinel[2]) {
			await migrate();
			const rows = await pg`select value from kv where namespace = ${ruleNamespace} and split_part(key, ':', 1) = ${encodeURIComponent(decodeURIComponent(sentinel[1]))} order by updated_at, key`;
			return json(rows.map((row) => row.value));
		}

		if (sentinel && ctx.method === "POST" && !sentinel[2]) {
			const value = await ctx.body();
			if (typeof value !== "string" || !value.trim()) return invalidArgument();
			const rule: SentinelRule = { id: crypto.randomUUID(), value: value.trim() };
			const key = `${encodeURIComponent(decodeURIComponent(sentinel[1]))}:${rule.id}`;
			await migrate();
			await pg`insert into kv (namespace, key, value) values (${ruleNamespace}, ${key}, ${rule})`;
			return json(rule);
		}

		if (sentinel && ctx.method === "DELETE" && sentinel[2]) {
			const key = `${encodeURIComponent(decodeURIComponent(sentinel[1]))}:${decodeURIComponent(sentinel[2])}`;
			await migrate();
			const deleted = await pg`delete from kv where namespace = ${ruleNamespace} and key = ${key} returning key`;
			if (!deleted.length) return resourceNotFound("EmailSentinel:RuleNotFound", { ruleId: decodeURIComponent(sentinel[2]) });
			return new Response(null, { status: 204 });
		}

		if (ctx.method === "GET" && path.includes("/rules")) return json([]);

		return undefined;
	},
} satisfies Service;
