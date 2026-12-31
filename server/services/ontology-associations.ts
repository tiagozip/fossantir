import { pg } from "../db";
import { can } from "../lib/authz";
import { state } from "../lib/compass-state";
import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { locationFor } from "../lib/ontology-permission-projects";
import { json, type Service } from "../router";

const prefix = "/ontology-metadata/api/association/ontology";
const operations = /^(createOntologyEntityAssociation|updateOntologyEntityAssociation|deleteOntologyEntityAssociations|loadAssociatedOntologyEntities|loadOntologyEntityAssociation)$/;
const tagged = (value: unknown): unknown => {
	if (!value || typeof value !== "object") return undefined;
	const record = value as Record<string, unknown>;
	if (typeof record.type !== "string" || !Object.hasOwn(record, record.type)) return undefined;
	return record[record.type];
};
const rid = (value: unknown): value is string => typeof value === "string" && value.length > 0;

const viewable = async (ontology: string) => {
	const governed = [ontology, (await locationFor(ontology))?.projectRid].find((target) => target && state.roleGrants[target]);
	return !governed || can(currentUser().id, governed, "ontology:view");
};

export default {
	name: "ontology-associations",
	prefix,
	handle: async ({ path, method, body }) => {
		const [, ontology, operation, extra] = path.slice(prefix.length).split("/");
		if (!ontology || !operation || extra !== undefined || !operations.test(operation)) return undefined;
		if (method !== (operation.startsWith("load") ? "POST" : "PUT")) return undefined;
		if (!(await viewable(ontology))) return permissionDenied();
		const input = await body();
		if (operation === "loadOntologyEntityAssociation") {
			if (!rid(tagged(input?.ontologyEntityRid))) return invalidArgument();
			const rows = await pg`select association from ontology_entity_associations where ontology=${ontology} and entity=${input.ontologyEntityRid}`;
			return json({ response: rows.map((row) => row.association) });
		}
		if (operation === "loadAssociatedOntologyEntities") {
			const resourceRid = tagged(input?.rid);
			if (!rid(resourceRid)) return invalidArgument();
			const rows = await pg`select association from ontology_entity_associations where ontology=${ontology} and resource -> (resource ->> 'type') ->> 'rid' = ${resourceRid}`;
			return json({ response: rows.map((row) => row.association) });
		}
		if (!(await can(currentUser().id, ontology, "ontology:edit"))) return permissionDenied();
		const identifiers = operation === "deleteOntologyEntityAssociations" ? input?.ontologyAssociationIdentifiers : [input];
		if (!Array.isArray(identifiers) || identifiers.some((item) => {
			const resource = tagged(item?.associatedResourceIdentifier) as { rid?: unknown } | undefined;
			return !rid(tagged(item?.ontologyEntityRid)) || !rid(resource?.rid);
		})) return invalidArgument();
		if (operation === "deleteOntologyEntityAssociations") {
			await pg.begin(async (tx) => {
				for (const item of identifiers) await tx`delete from ontology_entity_associations where ontology=${ontology} and entity=${item.ontologyEntityRid} and resource=${item.associatedResourceIdentifier}`;
			});
			return json({});
		}
		if (operation === "createOntologyEntityAssociation") {
			const rows = await pg`insert into ontology_entity_associations (ontology, entity, resource, association) values (${ontology},${input.ontologyEntityRid},${input.associatedResourceIdentifier},${input}) on conflict do nothing returning ontology`;
			return rows.length ? json({}) : conflict();
		}
		const rows = await pg`update ontology_entity_associations set association=${input} where ontology=${ontology} and entity=${input.ontologyEntityRid} and resource=${input.associatedResourceIdentifier} returning ontology`;
		return rows.length ? json({}) : resourceNotFound();
	},
} satisfies Service;
