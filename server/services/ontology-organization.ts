import { kvGet, kvSet, migrate } from "../db";
import { organizationsOf } from "../lib/access";
import { org } from "../lib/store";
import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { json, type Service } from "../router";

const service = (prefix: string): Service => ({
	name: "ontology-organization",
	prefix,
	handle: async ({ path, method, body }) => {
		const match = path.slice(prefix.length).match(/^\/(getSettings|setSettings)\/([^/]+)$/);
		if (!match) return;
		const user = currentUser();
		const memberships = organizationsOf(user.id);
		const target = decodeURIComponent(match[2]);
		const organization = target === "user" ? (memberships[0] ?? org.rid) : target;
		if (memberships.length ? !memberships.includes(organization) : !user.isAdmin && organization !== org.rid)
			return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		if (match[1] === "getSettings" && method === "POST")
			return json(await kvGet("ontology-organization-settings", organization) ?? { usage: { usageEnabled: false } });
		if (match[1] !== "setSettings" || method !== "PUT") return;
		if (!hasCurrentOrganizationRole("organization-administrator"))
			return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		const settings = await body();
		if (typeof settings?.usage?.usageEnabled !== "boolean")
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { field: "usage.usageEnabled" } }, 400);
		await migrate();
		await kvSet("ontology-organization-settings", organization, settings);
		return new Response(null, { status: 204 });
	},
});

export default service("/ai-fde/api/organization");
export const metadataOrganization = service("/ontology-metadata/api/organization");
