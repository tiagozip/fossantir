import { kvGet, kvSet, migrate, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const forbidden = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
const isRecord = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);

const mount = (prefix: string): Service => ({
	name: `type-group-orgs-${prefix}`,
	prefix,
	handle: async ({ path, method, body }) => {
		if (method !== "PUT" || (path !== prefix && path !== `${prefix}/get`)) return undefined;
		const input = await body();
		if (!isRecord(input)) return invalid();
		if (path.endsWith("/get")) {
			if (!Array.isArray(input.typeGroupRids) || !input.typeGroupRids.every((rid: unknown) => typeof rid === "string")) return invalid();
			const organizationRidByTypeGroupRid: Record<string, string[]> = Object.create(null);
			for (const rid of input.typeGroupRids) {
				organizationRidByTypeGroupRid[rid] = (await kvGet<string[]>("type-group-orgs", rid)) ?? [];
			}
			return json({ organizationRidByTypeGroupRid });
		}
		if (!currentUser().isAdmin) return forbidden();
		const mapping = input.organizationRidByTypeGroupRid;
		if (!isRecord(mapping) || !Object.values(mapping).every(value => Array.isArray(value) && value.every(rid => typeof rid === "string"))) return invalid();
		await migrate();
		await transaction(async () => {
			for (const [rid, organizations] of Object.entries(mapping).sort(([a], [b]) => a.localeCompare(b))) {
				await kvSet("type-group-orgs", rid, [...new Set(organizations as string[])]);
			}
		});
		return json({});
	},
});

export const aiFdeTypeGroupOrgs = mount("/ai-fde/api/type-groups/orgs");
export const ontologyTypeGroupOrgs = mount("/ontology-metadata/api/type-groups/orgs");
