import { kvGet, kvSet, pg, transaction } from "../db";
import { isAdminCaller, organizationsOf } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { org } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/foundry-container-service/api/licenses";
type License = Record<string, unknown> & { rid: string; organizationRid: string; organizationAccessLevels: Record<string, unknown> };
const read = async () => (await kvGet<Record<string, License>>("licenses", "state")) ?? {};
const notFound = (licenseRid: string) => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { licenseRid } }, 404);
const callerOrganizations = () => {
	const mine = organizationsOf(currentUser().id);
	return mine.length ? mine : [org.rid];
};
const readable = (license: License) => {
	if (isAdminCaller()) return true;
	return callerOrganizations().some((rid) => license.organizationRid === rid || rid in license.organizationAccessLevels);
};
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);

const svc: Service = {
	name: "licenses",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(prefix.length);
		if (rest && !/^\/[^/]+(?:\/(access|usage))?$/.test(rest)) return undefined;
		if (method !== "GET" && !currentUser().isAdmin) return permissionDenied();
		const organizationRid = url.searchParams.get("organizationRid") ?? "";
		if (organizationRid && !isAdminCaller() && !callerOrganizations().includes(organizationRid)) return permissionDenied();
		const operate = async () => {
			const licenses = await read();
			if (!rest && method === "GET") {
				const all = Object.values(licenses).filter(readable).filter((license) => !organizationRid || license.organizationRid === organizationRid || organizationRid in license.organizationAccessLevels);
				const offset = Math.max(0, Number(url.searchParams.get("pageToken") ?? 0) || 0);
				const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") ?? 100) || 100, 1000));
				return json({ licenses: all.slice(offset, offset + limit), nextPageToken: offset + limit < all.length ? String(offset + limit) : null });
			}
			if (!rest && method === "POST") {
				const input = await body();
				if (!organizationRid || !input || typeof input.name !== "string" || !input.name.trim()) return invalid();
				const license: License = { ...input, rid: `ri.foundry-container-service.main.license.${crypto.randomUUID()}`, organizationRid, status: input.status ?? { type: "approved", approved: {} }, organizationAccessLevels: { [organizationRid]: input.accessLevel ?? { type: "allowedForOrg", allowedForOrg: {} } } };
				licenses[license.rid] = license;
				await kvSet("licenses", "state", licenses);
				return json({ license });
			}
			if (!rest) return undefined;
			const [rawRid, suffix] = rest.slice(1).split("/");
			const rid = decodeURIComponent(rawRid);
			const license = licenses[rid];
			if (!license || !readable(license)) return notFound(rid);
			if (method !== "GET" && !isAdminCaller() && !callerOrganizations().includes(license.organizationRid)) return permissionDenied();
			if (organizationRid && license.organizationRid !== organizationRid && !(organizationRid in license.organizationAccessLevels) && !(method === "PUT" && suffix === "access")) return notFound(rid);
			if (!suffix && method === "GET") return json(license);
			if (!suffix && method === "DELETE") {
				delete licenses[rid];
				await kvSet("licenses", "state", licenses);
				await kvSet("license-usage", rid, { rstudio: { users: [] } });
				return new Response(null, { status: 204 });
			}
			if (suffix === "usage" && method === "GET") return json((await kvGet("license-usage", rid)) ?? { rstudio: { users: [] } });
			if (suffix === "usage" && method === "POST") {
				const input = await body();
				if (!input || !Array.isArray(input.rstudio?.users) || !input.rstudio.users.every((user: unknown) => typeof user === "string")) return invalid();
				const usage = { ...input, rstudio: { ...input.rstudio, users: [...new Set(input.rstudio.users)] } };
				await kvSet("license-usage", rid, usage);
				return json(usage);
			}
			if (method !== "PUT") return undefined;
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
			if (suffix === "access") {
				if (!organizationRid || !["allowedForOrg", "allowedForGroups"].includes(input.accessLevel?.type)) return invalid();
				license.organizationAccessLevels[organizationRid] = input.accessLevel;
			} else {
				if (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim())) return invalid();
				licenses[rid] = { ...license, ...input, rid, organizationRid: license.organizationRid, organizationAccessLevels: license.organizationAccessLevels };
			}
			await kvSet("licenses", "state", licenses);
			return json(licenses[rid]);
		};
		if (method === "GET") return operate();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext('licenses'))`;
			return operate();
		});
	},
};

export default svc;
