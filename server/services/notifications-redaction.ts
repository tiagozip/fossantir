import { kvGet, kvSet } from "../db";
import { organizationsOf } from "../lib/access";
import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";

const prefix = "/notifications/api/settings/redaction";
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
const svc: Service = {
	name: "notifications-redaction",
	prefix,
	handle: async ({ path, method, body }) => {
		const organizationRid = decodeURIComponent(path.slice(prefix.length + 1));
		if (!organizationRid || organizationRid.includes("/")) return undefined;
		const memberships = organizationsOf(currentUser().id);
		if (memberships.length && !memberships.includes(organizationRid)) return denied();
		if (method === "GET") {
			return json({ redactionSetting: (await kvGet("notifications-redaction", organizationRid)) ?? null });
		}
		if (method === "PUT") {
			if (!hasCurrentOrganizationRole("organization-administrator")) return denied();
			const input = await body();
			if (!input || typeof input !== "object") return invalidArgument();
			await kvSet("notifications-redaction", organizationRid, input.redactionSetting ?? input);
			return json(null);
		}
		return undefined;
	},
};
export default svc;
