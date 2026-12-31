import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";

const call = async (method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => body });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBeLessThan(300);
	return response.json();
};
const integration = (name: string, observationSpecId: string, extra: Record<string, unknown> = {}) => ({
	id: { sourceSystemId: `system-${name}`, collectionId: name, observationSpecId },
	name,
	...extra,
});
const register = async (namespace: string, value: ReturnType<typeof integration>) => {
	const result = await call("POST", "/integrations/register", { integrations: [{ integration: value, destination: { namespace } }] });
	return Object.keys(result.integrations)[0];
};

test("catalog debug resolves and mutates persisted integrations", async () => {
	const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const schemaId = `schema-${crypto.randomUUID()}`;
	const schema = { id: schemaId, schema: { type: "observationSpec", observationSpec: { liveFields: [{ name: "position" }] } } };
	await call("PUT", "/v1/geotime/live/schema/register", { schema, destination: { namespace } });
	expect((await call("PUT", "/debug/schema/delete", { schemaId, namespace })).deleted).toBe(true);
	expect((await call("PUT", "/v1/load/schema", { schemaId, namespace })).schema).toBeNull();
	const rid = await register(namespace, integration("debug", schemaId, { markings: ["removed-marking"] }));
	const bySchema = await call("PUT", "/debug/integrations/bySchema", { schemaId });
	expect(bySchema.integrations[rid].name).toBe("debug");
	const resolved = await call("PUT", "/debug/integrationRid/backresolve", { integrationRids: [rid] });
	expect(resolved.integrations[rid].namespace).toBe(namespace);
	const gatekeeper = await call("PUT", "/debug/integrations/gatekeeper-rids", { integrationRids: [rid] });
	expect(gatekeeper.gatekeeperRids[rid]).toBe(namespace);
	expect((await call("PUT", "/debug/integrations/safeName", { integrationRid: rid, safeName: "debug-series" })).updated).toBe(1);
	expect((await call("POST", "/debug/integrations/remove-inactive-marking", { integrationRid: rid })).removedMarkings).toEqual(["removed-marking"]);
	const loaded = await call("PUT", "/v1/load/integrations-for-integration-rids", { integrationRids: [rid] });
	expect(loaded.integrations[rid].safeName).toBe("debug-series");
	expect(loaded.integrations[rid].markings).toEqual([]);
	expect((await call("PUT", "/debug/delete/integration/peered", { integrationRid: rid })).deleted).toBe(0);
	expect((await call("PUT", "/debug/delete/integration/force", { integrationRid: rid })).deleted).toBe(1);
	expect((await call("PUT", "/v1/load/integrations-for-integration-rids", { integrationRids: [rid] })).integrations).toEqual({});
	const peeredRid = await register(namespace, integration("peer", schemaId, { peered: true }));
	expect((await call("PUT", "/debug/delete/integration/peered", { integrationRid: peeredRid })).deleted).toBe(1);
	expect((await call("PUT", "/v1/load/integrations-for-integration-rids", { integrationRids: [peeredRid] })).integrations).toEqual({});
});
