import { authorize } from "../lib/access";
import {
	operationsForResource,
	operationsForRole,
	refreshCustomRoles,
	resolvePrincipal,
} from "../lib/authz";
import { type RoleGrant, saveState, state } from "../lib/compass-state";
import { canManageWith, grantFrom, grantKey, isOntology, OntologyGrantError, patchedOntologyGrants } from "../lib/ontology-grants";
import { linkTypeDefs, objectTypeDefs } from "../lib/store";
import {
	entityRids,
	locationFor,
	migrationStatus,
	moveEntities,
	packageMembers,
	revertPublic,
	updatePackage,
} from "../lib/ontology-permission-projects";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ontology-metadata/api/permissions";
type Json = Record<string, any>;

const principalOf = ({ principal }: RoleGrant) => {
	if (principal.type === "EVERYONE") return { type: "everyone", everyone: {} };
	const type = principal.type.toLowerCase();
	return { type, [type]: { [type]: principal.id } };
};
const canEditWith = (role: string) =>
	operationsForRole(role).includes("ontology:edit");
const grantedPrincipals = (
	grants: RoleGrant[],
	allowed: (role: string) => boolean,
) => [
	...new Set(
		grants
			.filter(
				(grant) => grant.principal.type !== "EVERYONE" && allowed(grant.role),
			)
			.map((grant) => grant.principal.id),
	),
];
const entityRid = (entity: Json) => {
	if (!entity || typeof entity !== "object") return undefined;
	const type = entity.type;
	const rid = entity[type] ?? entity.rid;
	return typeof rid === "string" && rid.startsWith("ri.") ? rid : undefined;
};

const permissions = async (rid: string, userId?: string) => {
	await refreshCustomRoles();
	const principal = await resolvePrincipal(userId);
	const location = await locationFor(rid);
	const target =
		!state.roleGrants[rid] && location?.projectRid ? location.projectRid : rid;
	const granted = new Set(operationsForResource(target, principal));
	const canView = granted.has("ontology:view");
	const canEdit = granted.has("ontology:edit");
	const canManage = granted.has("compass:change-resource-permission");
	return {
		canView,
		canEdit,
		canDelete: canManage,
		canAddDatasources: canEdit,
		canUpdateRoles: canManage,
		canUseNotifications: canEdit,
		canOverrideNotificationRedaction: canManage,
		canCreateActionTypes: canEdit,
		canCreateLinkTypes: canEdit,
		canCreateObjectTypes: canEdit,
		canCreateRuleSets: canEdit,
		canCreateWorkflows: canEdit,
		canUseNotificationsWithActionType: canEdit,
		canCreateSharedPropertyTypes: canEdit,
		canCreateInterfaceTypes: canEdit,
		canCreateTypeGroups: canEdit,
		canUpdateOntology: canEdit,
		canDeleteOntology: canManage,
		datasourcePermissions: {},
		propertySecurityGroupPermissions: {},
		objectEditPolicyPermissions: {
			canCreate: canEdit,
			canEdit,
			canDelete: canManage,
		},
		permissionModel: location?.publicProject
			? {
					type: "publicProject",
					publicProject: { projectRid: location.projectRid },
				}
			: {
					type: "roles",
					roles: {
						grants: canView
							? (state.roleGrants[target] ?? []).map((grant) => ({
									role: grant.role,
									principal: principalOf(grant),
								}))
							: [],
					},
				},
		hasRolesApplied: !!state.roleGrants[target],
	};
};

const singleKinds = new Set([
	"ontology",
	"objectType",
	"linkType",
	"actionType",
	"ruleSet",
	"workflow",
	"sharedPropertyType",
	"interfaceType",
]);
const bulkKinds: Record<string, string> = {
	interfaceTypes: "interfaceType",
	sharedPropertyTypes: "sharedPropertyType",
	typeGroups: "typeGroup",
	ontologies: "ontology",
	objectTypes: "objectType",
	linkTypes: "linkType",
	actionTypes: "actionType",
};

const updateRoles = async (request: Json) => {
	if (!request || typeof request !== "object" || Array.isArray(request))
		return invalidArgument();
	const entries = Array.isArray(request.entitiesAndGrantPatches)
		? request.entitiesAndGrantPatches
		: [request];
	const changes = new Map<string, RoleGrant[]>();
	for (const entry of entries) {
		if (!entry || typeof entry !== "object") return invalidArgument();
		const rid = entityRid(entry.entity);
		if (!rid || !Array.isArray(entry.grantPatches)) return invalidArgument();
		if (isOntology(rid)) {
			const patched = await patchedOntologyGrants(rid, entry.grantPatches, changes.get(rid)).catch((error) => {
				if (error instanceof OntologyGrantError) return error;
				throw error;
			});
			if (patched instanceof OntologyGrantError) return invalidArgument("Default:InvalidArgument", { message: patched.message });
			if (entry.grantPatches.length) changes.set(rid, patched);
			continue;
		}
		if (!(await permissions(rid)).canUpdateRoles) return permissionDenied();
		let grants = [...(changes.get(rid) ?? state.roleGrants[rid] ?? [])];
		for (const patch of entry.grantPatches) {
			if (!patch || typeof patch !== "object") return invalidArgument();
			const grant = grantFrom(patch.roleGrant);
			if (!grant || !["ADD", "REMOVE"].includes(patch.patchOperation))
				return invalidArgument();
			grants = grants.filter(
				(existing) => grantKey(existing) !== grantKey(grant),
			);
			if (patch.patchOperation === "ADD") grants.push(grant);
		}
		changes.set(rid, grants);
	}
	if (!request.dryRun) {
		for (const [rid, grants] of changes) state.roleGrants[rid] = grants;
		await saveState();
	}
	return json({});
};

const service: Service = {
	name: "ontology-permissions",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		const single = rest.match(
			/^\/(ontology|objectType|linkType|actionType|ruleSet|workflow|sharedPropertyType|interfaceType)\/([^/]+)$/,
		);
		if (method === "GET" && single && singleKinds.has(single[1]))
			return json(await permissions(decodeURIComponent(single[2])));
		if (method === "GET" && rest === "/ontologyCreate") {
			const result = await permissions("ri.compass.main.folder.root");
			return json({ canCreateOntology: result.canEdit });
		}
		const bulk = rest.match(
			/^\/(interfaceTypes|sharedPropertyTypes|typeGroups|ontologies|objectTypes|linkTypes|actionTypes)(\/users)?$/,
		);
		if (method === "PUT" && bulk) {
			const request = await body();
			if (!request || typeof request !== "object" || Array.isArray(request))
				return invalidArgument();
			if (
				bulk[1] === "ontologies" &&
				request.ontologies !== undefined &&
				(!Array.isArray(request.ontologies) ||
					request.ontologies.some(
						(item: Json) => !item || typeof item !== "object",
					))
			)
				return invalidArgument();
			const kind = bulkKinds[bulk[1]];
			const values =
				request[`${kind}Rids`] ??
				(kind === "ontology"
					? request.ontologies?.map(
							(item: Json) => item.ontologyRid ?? item.rid,
						)
					: []);
			if (
				!Array.isArray(values) ||
				values.some((rid: unknown) => typeof rid !== "string" || !rid.startsWith("ri."))
			)
				return invalidArgument();
			if (bulk[2]) {
				const userIds = request.userIds ?? request.users;
				if (
					!Array.isArray(userIds) ||
					userIds.some((id: unknown) => typeof id !== "string" || !id.trim())
				)
					return invalidArgument();
				return json({
					[`${kind}Permissions`]: Object.fromEntries(
						await Promise.all(
							values.map(async (rid: string) => {
								const { canView } = await permissions(rid);
								return [rid, Object.fromEntries(
									await Promise.all(
										userIds.filter((userId: string) => canView || userId === currentUser().id).map(async (userId: string) => [
											userId,
											await permissions(rid, userId),
										]),
									),
								)];
							}),
						),
					),
				});
			}
			return json({
				[`${kind}Permissions`]: Object.fromEntries(
					await Promise.all(
						values.map(async (rid: string) => [rid, await permissions(rid)]),
					),
				),
			});
		}
		if (
			method === "POST" &&
			(rest === "/updateEntityRoles" || rest === "/bulkUpdateEntityRoles")
		)
			return updateRoles(await body());
		const suggested = rest.match(
			/^\/suggestRoles\/(objectType|linkType|actionType)\/([^/]+)(\/datasource)?$/,
		);
		if (method === "GET" && suggested) {
			const rid = decodeURIComponent(suggested[2]);
			if (!(await permissions(rid)).canView) return permissionDenied();
			const object = objectTypeDefs.find((item) => item.rid === rid);
			const link = linkTypeDefs.find((item) => item.rid === rid);
			const linkedObjects = link
				? objectTypeDefs.filter((item) =>
						[link.fromObjectType, link.toObjectType].includes(item.id),
					)
				: [];
			const datasets = [object, ...linkedObjects]
				.map((item) => item?.datasetRid)
				.filter((item): item is string => !!item);
			const decisions = await Promise.all(datasets.map((item) => authorize(item)));
			const sources = suggested[3]
				? datasets.filter((_, index) => decisions[index].allowed)
				: [rid];
			const location = await locationFor(rid);
			const grants = sources.flatMap(
				(source) => state.roleGrants[source] ?? (source === rid && location?.projectRid ? state.roleGrants[location.projectRid] ?? [] : []),
			);
			return json({
				editors: grantedPrincipals(
					grants,
					(role) => canEditWith(role) && !canManageWith(role),
				),
				owners: grantedPrincipals(grants, canManageWith),
			});
		}
		if (method === "POST" && rest === "/getEditorsForObjectType") {
			const request = await body();
			const rid = request.objectTypeRid;
			if (typeof rid !== "string") return invalidArgument();
			if (!(await permissions(rid)).canView) return permissionDenied();
			const location = await locationFor(rid);
			const target =
				!state.roleGrants[rid] && location?.projectRid ? location.projectRid : rid;
			return json({
				editors: grantedPrincipals(state.roleGrants[target] ?? [], canEditWith),
			});
		}
		if (method === "PUT" && rest === "/migrateEntitiesToProjects") {
			const request = await body();
			const source = request.entitiesToMoveV2 ?? request.entitiesToMove;
			if (!source || typeof source !== "object" || Array.isArray(source))
				return invalidArgument();
			const destinations = Object.fromEntries(
				Object.entries(source).map(([rid, items]) => [rid, entityRids(items)]),
			);
			const projects = Object.keys(destinations);
			const rids = Object.values(destinations).flat();
			if (
				!projects.length ||
				!rids.length ||
				projects.some((rid) => !rid.startsWith("ri."))
			)
				return invalidArgument();
			for (const rid of [...projects, ...rids])
				if (!(await permissions(rid)).canUpdateRoles) return permissionDenied();
			return json(await moveEntities(destinations, true));
		}
		if (method === "PUT" && rest === "/entityProjectsMigrationStatus") {
			const rids = entityRids(await body());
			const visible = await Promise.all(
				rids.map(async (rid) => (await permissions(rid)).canView),
			);
			return json(await migrationStatus(rids.filter((_, index) => visible[index])));
		}
		const packageRoute = rest.match(/^\/packages\/([^/]+)(\/roles)?$/);
		if (method === "PUT" && packageRoute) {
			const packageRid = decodeURIComponent(packageRoute[1]);
			if (!(await permissions(packageRid)).canUpdateRoles)
				return permissionDenied();
			if (packageRoute[2]) {
				const request = await body();
				const members = await packageMembers(packageRid);
				return updateRoles({
					entitiesAndGrantPatches: [packageRid, ...members].map((rid) => ({
						entity: { type: "rid", rid },
						grantPatches: request.grantPatches,
					})),
				});
			}
			const request = await body();
			for (const rid of entityRids(request))
				if (!(await permissions(rid)).canUpdateRoles) return permissionDenied();
			return json(await updatePackage(packageRid, request));
		}
		if (
			method === "POST" &&
			[
				"/revertPublicProjectEntity",
				"/bulkRevertPublicProjectEntities",
			].includes(rest)
		) {
			const request = await body();
			for (const rid of entityRids(request))
				if (!(await permissions(rid)).canUpdateRoles) return permissionDenied();
			return json(await revertPublic(request));
		}
		if (method === "POST" && rest === "/moveOntologyEntities") {
			const request = await body();
			const destination =
				request.projectRid ??
				request.targetProjectRid ??
				request.destinationProjectRid;
			const rids = entityRids(request.entities ?? request.entityRids);
			if (
				!rids.length ||
				typeof destination !== "string" ||
				!destination.startsWith("ri.")
			)
				return invalidArgument();
			for (const rid of [destination, ...rids])
				if (!(await permissions(rid)).canUpdateRoles) return permissionDenied();
			return json(await moveEntities({ [destination]: rids }));
		}
		return undefined;
	},
};

export default service;
