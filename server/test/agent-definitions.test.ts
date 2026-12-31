import { expect, test } from "bun:test";
import agentEngine from "../services/agent-engine";

const base = "/agent-engine/api";
const call = async (method: string, path: string, value?: unknown) => {
 const url = new URL(`http://localhost${base}${path}`);
 const response = await agentEngine.handle({path: url.pathname, url, method, req: new Request(url, { method }), body: async () => value ?? {}});
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 return {status: response.status, data: await response.json() as any};
};

test("definitions, versioned specs and batch lookups share persisted state", async () => {
 const apiName = `agent_${crypto.randomUUID()}`;
 const runtimeId = crypto.randomUUID();
 const created = await call("POST", "/definitions", {apiName, ontologyRid: "ontology-a", externalRuntimeId: runtimeId});
 const id = created.data.rid;
 expect((await call("GET", `/definitions/${id}`)).data.apiName).toBe(apiName);
 expect((await call("GET", `/definitions/resolveApiName/ontology-a/${apiName}`)).data.rid).toBe(id);
 expect((await call("GET", `/definitions/resolveApiName/ontology-b/${apiName}`)).status).toBe(404);
 expect((await call("POST", `/definitions/${id}/specs/1.0.0`, {spec: {description: "first"}})).status).toBe(200);
 expect((await call("POST", `/definitions/${id}/specs/1.2.0`, {spec: {description: "newer"}})).status).toBe(200);
 expect((await call("POST", `/definitions/${id}/specs/2.0.0`, {spec: {description: "major"}})).status).toBe(200);
 expect((await call("GET", `/definitions/${id}/specs/1.0.0`)).data.spec.description).toBe("first");
 expect((await call("GET", `/definitions/${id}/latestSpec?range=%5E1.0.0`)).data.spec.description).toBe("newer");
 expect((await call("GET", `/definitions/${id}/latestSpec?range=%5E3.0.0`)).data.type).toBe("noSpecs");
 const all = await call("POST", `/definitions/${id}/specs/getAll`);
 expect(all.data.specs.map((s: any) => s.version)).toEqual(["1.0.0", "1.2.0", "2.0.0"]);
 const batch = await call("POST", "/definitions/batch/definitions", {rids: [id, "missing"]});
 expect(Object.keys(batch.data.definitions)).toEqual([id]);
 const specs = await call("POST", "/definitions/batch/specs", {specs: [{rid: id, version: "1.0.0"}, {rid: id, version: "9.0.0"}]});
 expect(specs.data.specs[id]["1.0.0"].description).toBe("first");
 expect(specs.data.specs[id]["9.0.0"]).toBeUndefined();
 const external = await call("POST", "/definitions/batch/resolveExternalRuntimeIds", {externalRuntimeIds: [runtimeId, "missing"]});
 expect(external.data.definitions[runtimeId].rid).toBe(id);
 expect(Object.keys(external.data.definitions)).toEqual([runtimeId]);
});
