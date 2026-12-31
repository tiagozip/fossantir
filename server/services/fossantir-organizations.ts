import {
	authorize,
	createOrganization,
	deleteOrganization,
	isAdminCaller,
	listOrganizations,
	organizationOf,
	organizationsOf,
	setOrganizationMembers,
} from "../lib/access";
import { currentUser } from "../lib/current-user";
import { byRid, org } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/fossantir/api/organizations";

const forbidden = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Organization:AdminRequired" }, { status: 403 });

export default {
	name: "fossantir-organizations",
	prefix,
	handle: async ({ path, method, body, url }: Ctx) => {
		const rest = path.slice(prefix.length);
		if (method === "GET" && rest === "/current") {
			const mine = organizationsOf(currentUser().id);
			return json({ organizations: mine.length ? mine : [org.rid], confined: mine.length > 0 });
		}
		if (method === "GET" && rest === "/authorize") {
			const rid = url.searchParams.get("rid") ?? "";
			const operation = url.searchParams.get("operation") ?? undefined;
			return json(await authorize(rid, operation));
		}
		if (!isAdminCaller()) return forbidden();
		if (method === "GET" && (rest === "" || rest === "/")) return json({ organizations: listOrganizations() });
		if (method === "POST" && (rest === "" || rest === "/")) {
			const input = await body();
			const name = typeof input?.name === "string" ? input.name.trim() : "";
			if (!name) return json({ error: "name is required" }, { status: 400 });
			if (listOrganizations().some((o) => o.name.toLowerCase() === name.toLowerCase()))
				return json({ error: `an organization named ${name} already exists` }, { status: 409 });
			return json(createOrganization(name));
		}
		const members = rest.match(/^\/([^/]+)\/members$/);
		if (members && method === "PUT") {
			const input = await body();
			const ids = Array.isArray(input?.members) ? input.members.filter((m: unknown) => typeof m === "string") : null;
			if (!ids) return json({ error: "members must be a list of user ids" }, { status: 400 });
			const updated = setOrganizationMembers(decodeURIComponent(members[1]), ids);
			return updated ? json(updated) : json({ error: "organization not found" }, { status: 404 });
		}
		const stamp = rest.match(/^\/([^/]+)\/resources\/([^/]+)$/);
		if (stamp && method === "PUT") {
			const orgRid = decodeURIComponent(stamp[1]);
			const resource = byRid(decodeURIComponent(stamp[2]));
			if (!resource) return json({ error: "resource not found" }, { status: 404 });
			if (!listOrganizations().some((o) => o.rid === orgRid))
				return json({ error: "organization not found" }, { status: 404 });
			resource.organization = orgRid;
			return json({ rid: resource.rid, organization: organizationOf(resource.rid) });
		}
		const one = rest.match(/^\/([^/]+)$/);
		if (one && method === "DELETE")
			return deleteOrganization(decodeURIComponent(one[1]))
				? new Response(null, { status: 204 })
				: json({ error: "organization not found" }, { status: 404 });
		return undefined;
	},
} satisfies Service;
