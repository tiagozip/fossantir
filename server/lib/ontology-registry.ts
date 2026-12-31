import { kvGet, kvSet, pg, transaction } from "../db";
import { AccessDeniedError } from "./access";
import { can } from "./authz";
import { saveState, state } from "./compass-state";
import { currentUser } from "./current-user";
import { CHANGE_ROLES, mainOntologyRid as main, patchedOntologyGrants, startingGrants } from "./ontology-grants";

type Metadata = Record<string, unknown>;
const namespace = "ontology-registry";

const hasOwnGrants = (rid: string) => rid !== main && Boolean(state.roleGrants[rid]?.length);

const assertOntology = async (rid: string, operation: string) => {
	const [resource, needed] = hasOwnGrants(rid) ? [rid, operation] : [main, "ontology:edit"];
	if (await can(currentUser().id, resource, needed, resource === main ? undefined : true)) return;
	throw new AccessDeniedError({ allowed: false, resource, operation: needed, reason: "role" });
};

export const assertOntologyEdit = () => assertOntology(main, "ontology:edit");

export const canViewOntology = async (rid: string) =>
	!hasOwnGrants(rid) || can(currentUser().id, rid, "ontology:view", true);

export const ontologyRecords = async (defaults: Metadata): Promise<Record<string, Metadata>> => ({
	[main]: { ...defaults, ...(await kvGet<Metadata>("fossantir", "ontology-information")) },
	...(await kvGet<Record<string, Metadata>>(namespace, "records")),
});

const editRecords = async <T>(edit: (records: Record<string, Metadata>) => T) => transaction(async () => {
	await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
	const records = (await kvGet<Record<string, Metadata>>(namespace, "records")) ?? {};
	const result = edit(records);
	await kvSet(namespace, "records", records);
	return result;
});

const editableFields = (input: Metadata) => Object.fromEntries(Object.entries(input).filter(([key]) => ["apiName", "displayName", "description", "ontologyAdminConfig", "organizationMarkingIds"].includes(key)));

export const visibleOntologyRecords = async (defaults: Metadata) => {
	const records = Object.entries(await ontologyRecords(defaults));
	const visible = await Promise.all(records.map(([rid]) => canViewOntology(rid)));
	return Object.fromEntries(records.filter((_record, index) => visible[index]));
};

export const createOntologyRecord = async (input: Metadata) => {
	await assertOntologyEdit();
	const created = await editRecords((records) => {
	const id = crypto.randomUUID();
	const ontologyRid = `ri.ontology.main.ontology.${id}`;
	const version = `ri.ontology.main.ontology-version.${id}`;
	const record = { ...editableFields(input), ontologyRid, apiName: input.apiName ?? id, displayName: input.displayName ?? input.apiName ?? id, currentOntologyVersion: version, currentSystemOntologyVersion: version, defaultBranchRid: `ri.ontology.main.branch.${id}` };
	records[ontologyRid] = record;
	return record;
	});
	state.roleGrants[created.ontologyRid] = startingGrants(created.ontologyRid);
	await saveState();
	return created;
};

export const updateOntologyRecord = async (rid: string, input: Metadata, defaults: Metadata) => {
	await assertOntology(rid, "ontology:edit");
	const fields = editableFields(input);
	const patches = input.roleGrantPatches;
	const patched = patches != null && !(Array.isArray(patches) && !patches.length);
	const { record, grants } = await transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
		const records = (await kvGet<Record<string, Metadata>>(namespace, "records")) ?? {};
		if (rid !== main && !Object.hasOwn(records, rid)) return {};
		const grants = patched ? await patchedOntologyGrants(rid, patches) : undefined;
		if (rid === main) {
			const next = { ...(await kvGet<Metadata>("fossantir", "ontology-information")), ...fields };
			await kvSet("fossantir", "ontology-information", next);
			return { record: { ...defaults, ...next }, grants };
		}
		const next = { ...records[rid], ...fields };
		await kvSet(namespace, "records", { ...records, [rid]: next });
		return { record: next, grants };
	});
	if (grants) {
		state.roleGrants[rid] = grants;
		await saveState();
	}
	return record;
};

export const deleteOntologyRecord = async (rid: string) => {
	await assertOntology(rid, CHANGE_ROLES);
	const deleted = await editRecords((records) => {
		if (!Object.hasOwn(records, rid)) return false;
		delete records[rid];
		return true;
	});
	if (deleted) {
		delete state.roleGrants[rid];
		await saveState();
	}
	return deleted;
};
