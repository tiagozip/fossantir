import { kvGet, migrate, pg } from "../db";
import { isAdminCaller, organizationOf } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { locationFor } from "../lib/ontology-permission-projects";
import { linkTypeDefs, objectTypeDefs } from "../lib/store";
import { json, type Ctx, type Service } from "../router";
import { allActionTypes } from "./objects-writeback";
import { allObjectTypes } from "./ontology-metadata";

type Data = Record<string, unknown>;
const data = (value: unknown): Data => value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const requestedRids = (request: Data) => [...new Set([
	...strings(request.objectTypeRids), ...strings(request.linkTypeRids), ...strings(request.actionTypeRids),
	...strings(request.ruleSetRids), ...strings(request.sharedPropertyTypeRids), ...strings(request.interfaceTypeRids), ...strings(request.typeGroupRids),
])];
const service = (prefix: string): Service => ({
	name: "ontology-entities-migration",
	prefix: `${prefix}/migrate`,
	handle: async ({ path, method, body }: Ctx) => {
		const operation = path.slice(`${prefix}/migrate/`.length);
		if (operation === "getAdminMigrateEntitiesPermissions" && method === "GET") {
			await migrate();
			const roles = await pg`select role_id from user_organization_roles where user_id = ${currentUser().id}` as { role_id: string }[];
			return json({ canMigrateEntities: isAdminCaller() || roles.some((row) => row.role_id === "organization-administrator") });
		}
		if (operation === "migrationStatus" && method === "PUT") {
			const request = data(await body());
			const locations = await Promise.all(requestedRids(request).map(async (rid) => [rid, (await locationFor(rid)) ?? null]));
			return json({ type: "notStarted", notStarted: {}, entityLocations: Object.fromEntries(locations) });
		}
		if (["actionTypes", "adminOffboardOntologyEntities", "defaultToPrivate", "ontologyEntities", "organizationEntities"].includes(operation) && (method === "POST" || method === "PUT")) {
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { reason: "cross-ontology entity migration requires per-entity ontology ownership" } }, 400);
		}
		if (method !== "POST") return undefined;
		if (operation !== "getEntitiesWithOrganizationsInDefaultOntology" && operation !== "getEntityDependencies") return undefined;
		const request = data(await body());
		const objects = allObjectTypes();
		const links = linkTypeDefs;
		const actions = allActionTypes();
		const rids = requestedRids(request);
		if (operation === "getEntitiesWithOrganizationsInDefaultOntology") {
			const available = [...objects.map((item) => item.rid), ...links.map((item) => item.rid), ...actions.map((item) => item.metadata.rid)];
			const entities = await Promise.all((rids.length ? rids : available).map(async (rid) => [rid, await kvGet<string[]>("action-type-organizations", rid) ?? [organizationOf(rid)].filter(Boolean)]));
			return json({ entities: Object.fromEntries(entities) });
		}
		return json({ entityDependencies: Object.fromEntries(rids.map((rid) => {
			const object = objects.find((item) => item.rid === rid);
			const linked = links.filter((item) => item.rid === rid || item.fromObjectType === object?.id || item.toObjectType === object?.id);
			const objectTypeRids = [...new Set(linked.flatMap((item) => [item.fromObjectType, item.toObjectType]).map((id) => objectTypeDefs.find((entry) => entry.id === id)?.rid).filter((value): value is string => Boolean(value) && value !== rid))];
			return [rid, { objectTypeRids, linkTypeRids: linked.filter((item) => item.rid !== rid).map((item) => item.rid), datasetRids: object ? [object.datasetRid] : [] }];
		})) });
	},
});

export default service("/ai-fde/api");
export const metadataMigrations = service("/ontology-metadata/api");
