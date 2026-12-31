import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { createUser, deleteUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, payload: unknown, status = 200) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(status);
	return response.json();
};

test("ontology associations persist, reverse lookup, update, isolate and delete", async () => {
	const ontology = `ri.ontology.main.ontology.${crypto.randomUUID()}`;
	const otherOntology = `ri.ontology.main.ontology.${crypto.randomUUID()}`;
	const entity = { type: "workflowRid", workflowRid: `ri.ontology.main.workflow.${crypto.randomUUID()}` };
	const moduleRid = `ri.workshop.main.module.${crypto.randomUUID()}`;
	const resource = { type: "workshopModuleIdentifier", workshopModuleIdentifier: { rid: moduleRid } };
	const association = { ontologyEntityRid: entity, associatedResourceIdentifier: resource, associationMetadata: { type: "workshopModuleMetadata", workshopModuleMetadata: {} }, ontologyVersionAtAssociation: "v1" };
	const create = `/ontology-metadata/api/association/ontology/${ontology}/createOntologyEntityAssociation`;
	const update = `/ontology-metadata/api/association/ontology/${ontology}/updateOntologyEntityAssociation`;
	const remove = `/ontology-metadata/api/association/ontology/${ontology}/deleteOntologyEntityAssociations`;
	const loadByEntity = (rid = ontology) => call("POST", `/ontology-metadata/api/association/ontology/${rid}/loadOntologyEntityAssociation`, { ontologyEntityRid: entity });
	const loadByResource = (rid = moduleRid) => call("POST", `/ontology-metadata/api/association/ontology/${ontology}/loadAssociatedOntologyEntities`, { rid: { type: "workshopModuleRid", workshopModuleRid: rid } });
	await call("PUT", create, association);
	await call("PUT", create, association, 409);
	const other = { ...association, ontologyVersionAtAssociation: "other" };
	await call("PUT", `/ontology-metadata/api/association/ontology/${otherOntology}/createOntologyEntityAssociation`, other);
	expect(await loadByEntity()).toEqual({ response: [association] });
	expect(await loadByEntity(otherOntology)).toEqual({ response: [other] });
	const updated = { ...association, ontologyVersionAtAssociation: "v2" };
	await call("PUT", update, updated);
	expect(await loadByResource()).toEqual({ response: [updated] });
	expect(await loadByEntity()).toEqual({ response: [updated] });
	expect((await pg`select association from ontology_entity_associations where ontology=${ontology}`)[0]?.association).toEqual(updated);
	expect(await loadByResource("missing")).toEqual({ response: [] });
	await call("PUT", remove, { ontologyAssociationIdentifiers: [association] });
	expect(await pg`select association from ontology_entity_associations where ontology=${ontology}`).toHaveLength(0);
	expect(await loadByEntity()).toEqual({ response: [] });
	expect(await loadByEntity(otherOntology)).toEqual({ response: [other] });
	await call("PUT", update, association, 404);
});

test("associations refuse a user without access to the ontology", async () => {
	const ontology = `ri.ontology.main.ontology.${crypto.randomUUID()}`;
	const base = `/ontology-metadata/api/association/ontology/${ontology}`;
	const entity = { type: "workflowRid", workflowRid: `ri.ontology.main.workflow.${crypto.randomUUID()}` };
	const association = { ontologyEntityRid: entity, associatedResourceIdentifier: { type: "workshopModuleIdentifier", workshopModuleIdentifier: { rid: "ri.workshop.main.module.denied" } } };
	await call("PUT", `${base}/createOntologyEntityAssociation`, association);
	const username = `assoc-${crypto.randomUUID().slice(0, 8)}`;
	const { id } = await createUser({ username, email: `${username}@example.com` });
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		await userContext.run({ ...fallbackUser, id, isAdmin: false }, async () => {
			expect(await call("POST", `${base}/loadOntologyEntityAssociation`, { ontologyEntityRid: entity })).toEqual({ response: [association] });
			state.roleGrants[ontology] = [{ role: "compass:view", principal: { type: "USER", id: fallbackUser.id } }];
			await call("POST", `${base}/loadOntologyEntityAssociation`, { ontologyEntityRid: entity }, 403);
			await call("POST", `${base}/loadAssociatedOntologyEntities`, { rid: { type: "workshopModuleRid", workshopModuleRid: "ri.workshop.main.module.denied" } }, 403);
			await call("PUT", `${base}/deleteOntologyEntityAssociations`, { ontologyAssociationIdentifiers: [association] }, 403);
			state.roleGrants[ontology] = [{ role: "compass:view", principal: { type: "USER", id } }];
			expect(await call("POST", `${base}/loadOntologyEntityAssociation`, { ontologyEntityRid: entity })).toEqual({ response: [association] });
			await call("PUT", `${base}/updateOntologyEntityAssociation`, association, 403);
		});
	} finally {
		delete state.roleGrants[ontology];
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
		await deleteUser(id);
	}
	expect(await call("POST", `${base}/loadOntologyEntityAssociation`, { ontologyEntityRid: entity })).toEqual({ response: [association] });
});
