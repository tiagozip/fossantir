import { migrate, pg } from "../db";
import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const root = "/control-panel/api";
const prefix = `${root}/domain`;
type Domain = {
	name: string;
	aliases: string[];
	status: string;
	is_root: boolean;
	migrated_at: string | null;
};
const rows = async () => {
	await migrate();
	return (await pg`select name, aliases, status, is_root, migrated_at from control_panel_domains order by name`) as Domain[];
};
const one = async (name: string) => {
	await migrate();
	const [found] = (await pg`select * from control_panel_domains where name = ${name}`) as Domain[];
	return found;
};
const view = (row: Domain) => ({
	name: row.name,
	aliases: row.aliases,
	status: row.status,
});
export const validDnsName = (name: string) =>
	name.length <= 253 &&
	name
		.split(".")
		.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
const aliases = (value: unknown): string[] | undefined => {
	if (
		!value ||
		typeof value !== "object" ||
		!Array.isArray((value as { aliases?: unknown }).aliases)
	)
		return undefined;
	const list = (value as { aliases: unknown[] }).aliases;
	return list.every((v) => typeof v === "string" && /^[A-Z0-9_]+$/.test(v))
		? (list as string[])
		: undefined;
};
const missing = (name: string) => resourceNotFound("Domain:NotFound", { name });

const svc: Service = {
	name: "control-panel-domain",
	prefix,
	handle: async ({ path, method, body }) => {
		if (path === `${root}/domain` && method === "GET")
			return json((await rows()).map(view));
		if (path === `${root}/domain/all-domain-names` && method === "GET")
			return json((await rows()).map((r) => r.name));
		if (
			path === `${root}/domain/palantir-root-domain-names` &&
			method === "GET"
		)
			return json((await rows()).filter((r) => r.is_root).map((r) => r.name));
		if (
			path === `${root}/domain/environment-base-domain-names` &&
			method === "GET"
		)
			return json((await rows()).filter((r) => r.is_root).map((r) => r.name));
		if (path === `${root}/domain/migration-status` && method === "GET") {
			const migrated = (await rows()).filter((r) => r.migrated_at);
			return json({
				status: "COMPLETED",
				type: "completed",
				completed: { domains: migrated.map((r) => r.name) },
			});
		}
		const match = path.match(
			/^\/control-panel\/api\/domain\/([^/]+)(?:\/(can-create|migrate))?$/,
		);
		if (!match) return;
		if (method !== "GET" && !currentUser().isAdmin)
			return permissionDenied();
		const name = decodeURIComponent(match[1]).toLowerCase();
		const existing = await one(name);
		if (match[2] === "can-create" && method === "PUT") {
			const list = aliases(await body());
			if (!validDnsName(name) || !list) return json("UNSUPPORTED_DOMAIN");
			if (existing) return json("ALREADY_EXISTS");
			const roots = (await rows()).filter((r) => r.is_root);
			return json(
				roots.some((r) => name.endsWith(`.${r.name}`))
					? "AVAILABLE"
					: "UNSUPPORTED_PARENT_DOMAIN",
			);
		}
		if (match[2] === "migrate" && method === "PUT") {
			const [updated] =
				(await pg`update control_panel_domains set status = 'CREATED', migrated_at = coalesce(migrated_at, now()) where name = ${name} returning *`) as Domain[];
			return updated ? json(view(updated)) : missing(name);
		}
		if (match[2]) return;
		if (method === "GET")
			return existing ? json(view(existing)) : missing(name);
		if (method === "DELETE") {
			if (existing?.is_root) return invalidArgument("Domain:RootDomainCannotBeDeleted", { name });
			const deleted = await pg`delete from control_panel_domains where name = ${name} and not is_root returning name`;
			return deleted.length ? json(null) : missing(name);
		}
		if (method !== "POST" && method !== "PUT") return;
		const list = aliases(await body());
		if (!validDnsName(name) || !list) return invalidArgument("Domain:InvalidDomain", { name });
		if (method === "POST") {
			if (existing) return conflict("Domain:AlreadyExists", { name });
			if (!(await rows()).some((r) => r.is_root && name.endsWith(`.${r.name}`)))
				return invalidArgument("Domain:UnsupportedParentDomain", { name });
			const [inserted] =
				(await pg`insert into control_panel_domains (name, aliases) values (${name}, ${pg.json([...new Set(list)])}) on conflict do nothing returning *`) as Domain[];
			return inserted ? json(view(inserted)) : conflict("Domain:AlreadyExists", { name });
		}
		const [updated] =
			(await pg`update control_panel_domains set aliases = ${pg.json([...new Set(list)])} where name = ${name} returning *`) as Domain[];
		return updated ? json(view(updated)) : missing(name);
	},
};
export default svc;
