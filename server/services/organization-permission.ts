import { kvGet, kvSet } from "../db";
import { listOrganizations } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { operationsForOrganizationRoles } from "../lib/accounts";
import { type Ctx, json, type Service } from "../router";
import { administratorTypesOf, isEditorType, mayEditOrganization, organizationManagementState } from "./organization-management";

const prefix = "/multipass/api/organizations";
type Settings = { allowGroupVisibility: boolean; allowUserVisibility: boolean };
const namespace = "multipass-organization-visibility";
const error = (status: number) => json({ errorCode: status === 403 ? "PERMISSION_DENIED" : "NOT_FOUND", errorName: status === 403 ? "Default:PermissionDenied" : "Default:NotFound", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status });
const handle = async ({ path, method, body }: Ctx) => {
	const rest = path.slice(prefix.length);
	if (method === "PUT" && (rest === "/principal-visibility-settings" || rest === "/principal-visibility-settings/update")) {
		const input = await body();
		if (!listOrganizations().some((o) => o.rid === input?.organizationRid)) return error(404);
		const settings = (await kvGet<Settings>(namespace, input.organizationRid)) ?? { allowGroupVisibility: true, allowUserVisibility: true };
		if (rest.endsWith("/update")) {
			if (!(await mayEditOrganization(input.organizationRid))) return error(403);
			for (const key of ["allowGroupVisibility", "allowUserVisibility"] as const) {
				if (typeof input.settings?.[key] === "boolean") settings[key] = input.settings[key];
			}
			await kvSet(namespace, input.organizationRid, settings);
		}
		return json({ settings });
	}
	if (method !== "POST" || !["/access", "/administer/users", "/assign-managers"].includes(rest)) return undefined;
	const input = await body();
	const ids = Array.isArray(input) ? input : input?.organizationRids ?? [];
	if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
	const allowed: string[] = [];
	for (const rid of new Set<string>(ids)) {
		const organization = listOrganizations().find((o) => o.rid === rid);
		if (!organization) continue;
		const state = await organizationManagementState(rid);
		if (state.deleted || state.disabled) continue;
		const user = currentUser();
		const types = await administratorTypesOf(state.administrators, user.id);
		const operations = operationsForOrganizationRoles(user.roles ?? []);
		const administer = types.some(isEditorType);
		const canPerform = rest === "/access"
			? organization.members.includes(user.id) || types.length > 0
			: rest === "/administer/users"
				? types.includes("USER") || (organization.members.includes(user.id) && operations.includes("multipass:administer-user"))
				: organization.members.includes(user.id) && operations.includes("organization:assign-managers");
		if (user.isAdmin || administer || canPerform) allowed.push(rid);
	}
	return json({ hasAccessOrganizationRids: allowed, organizationRids: allowed });
};
export default { name: "organization-permission", prefix, handle } satisfies Service;
