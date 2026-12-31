import { expect, test } from "bun:test";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { objectTypeDefs } from "../lib/store";
import policyService, { aiFdeDetailedSecurityPolicy } from "../services/detailed-security-policy";

const call = async (request: unknown, service: { prefix: string; handle: typeof policyService.handle } = policyService) => {
 const path = service === policyService ? "/objects-data-funnel/api/detailed-security-policy/current" : "/ai-fde/api/detailed-security-policy/current";
 const url = new URL(`http://localhost${path}`);
 const response = await service.handle({ req: new Request(url, {method: "POST"}), url, path, method: "POST", body: async () => request });
 if (!response) throw new Error(`unhandled ${path}`);
 return response;
};

test("returns policies for the requested object types and their datasets", async () => {
 const rid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
 const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 objectTypeDefs.push({id: rid, rid, datasetRid, primaryKey: "id", titleProperty: null, displayName: null, pluralDisplayName: null, properties: []});
 attachPolicy(datasetRid, "gps:view", {type: "allow", allow: {}});
 const result = await (await call({objectTypes: [{rid}, {rid: "missing"}]})).json();
 expect(result.policies[0].policy).toEqual({type: "allow", allow: {}});
 expect(result.policies[1].policy).toBeNull();
 attachPolicy(rid, "gps:view", {type: "deny", deny: {}});
 expect((await (await call({objectTypes: [{rid}]})).json()).policies[0].policy.type).toBe("deny");
 expect((await (await call({objectTypes: [{rid}, {rid: "missing"}]}, aiFdeDetailedSecurityPolicy)).json()).policies[0].policy.type).toBe("deny");
 expect((await (await call({objectTypes: [{rid: "missing"}]}, aiFdeDetailedSecurityPolicy)).json()).policies[0].policy).toBeNull();
 clearPolicies(rid);
 clearPolicies(datasetRid);
 objectTypeDefs.splice(objectTypeDefs.findIndex((item) => item.rid === rid), 1);
});
