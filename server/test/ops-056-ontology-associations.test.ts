import { expect, test } from "bun:test";
import { migrate } from "../db";
import service from "../services/ontology-associations";

const ontology = `ri.ontology.main.ontology.${crypto.randomUUID()}`;
const base = `${service.prefix}/${ontology}`;
const call = async (method: string, operation: string, input: unknown) => {
 const url = new URL(`http://localhost${base}/${operation}`);
 const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input });
 expect(response?.status).toBe(200);
 return response!.json();
};
test("ontology entity associations support create, lookup, reverse lookup, update and delete", async () => {
 await migrate();
 const entity = { type: "workflowRid", workflowRid: `ri.ontology.main.workflow.${crypto.randomUUID()}` };
 const resource = { type: "workshopModuleIdentifier", workshopModuleIdentifier: { rid: `ri.workshop.main.module.${crypto.randomUUID()}` } };
 const association = { ontologyEntityRid: entity, associatedResourceIdentifier: resource, ontologyVersionAtAssociation: "v1" };
 await call("PUT", "createOntologyEntityAssociation", association);
 expect((await call("POST", "loadOntologyEntityAssociation", { ontologyEntityRid: entity })).response).toEqual([association]);
 const updated = { ...association, ontologyVersionAtAssociation: "v2" };
 await call("PUT", "updateOntologyEntityAssociation", updated);
 const reverse = await call("POST", "loadAssociatedOntologyEntities", { rid: { type: "workshopModuleRid", workshopModuleRid: resource.workshopModuleIdentifier.rid } });
 expect(reverse.response).toEqual([updated]);
 await call("PUT", "deleteOntologyEntityAssociations", { ontologyAssociationIdentifiers: [association] });
 expect((await call("POST", "loadOntologyEntityAssociation", { ontologyEntityRid: entity })).response).toEqual([]);
});
