import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { type Ctx, json } from "../router";

const namespace = "action-type-organizations";
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: {} }, { status: 400 });

export const actionTypeOrganizations = async (ctx: Ctx, path: string) => {
	const read = ctx.method === "POST" && ["/actions/orgs/get", "/actions/orgs/get/v2"].includes(path);
	const write = ctx.method === "PUT" && ["/actions/orgs", "/actions/orgs/v2"].includes(path);
	if (!read && !write) return undefined;
	const body = await ctx.body();
	if (read) {
		if (!Array.isArray(body?.actionTypeRids) || !body.actionTypeRids.every((rid: unknown) => typeof rid === "string")) return invalid();
		const entries = await Promise.all(body.actionTypeRids.map(async (rid: string) => [rid, (await kvGet<string[]>(namespace, rid)) ?? []]));
		return json({ organizationRidByActionTypeRid: Object.fromEntries(entries) });
	}
	if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", parameters: {} }, { status: 403 });
	const changes = body?.organizationRidByActionTypeRid;
	if (!changes || typeof changes !== "object" || Array.isArray(changes)) return invalid();
	const entries = Object.entries(changes);
	if (!entries.every(([rid, orgs]) => rid.length > 0 && Array.isArray(orgs) && orgs.every((org) => typeof org === "string" && org.length > 0))) return invalid();
	for (const [rid, orgs] of entries) await kvSet(namespace, rid, [...new Set(orgs as string[])]);
	return new Response(null, { status: 204 });
};
