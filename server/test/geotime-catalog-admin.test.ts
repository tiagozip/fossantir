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

test("catalog admin moves dispatch integrations, updates roles and overrides schema metadata", async () => {
	const source = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const destination = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const rid = await register(source, integration("dispatch", "dispatch-schema", { dispatchMigrated: true }));
	const listed = await call("POST", "/admin/integrations/dispatch-migrated", { namespace: source });
	expect(listed.integrations[rid].name).toBe("dispatch");
	const moved = await call("PUT", "/admin/integrations/dispatch-migrated/move", { integrationRids: [rid], destination: { namespace: destination } });
	expect(moved.moved).toEqual([rid]);
	expect((await call("POST", "/admin/integrations/dispatch-migrated", { namespace: source })).integrations).toEqual({});
	const added = await call("PUT", "/admin/integrations/roles/update", { integrationRid: rid, operation: "ADD", targets: { type: "groups", groups: ["analysts"] } });
	expect(added.success.roles.groups).toEqual(["analysts"]);
	expect((await call("PUT", "/v1/load/integrations-for-integration-rids", { integrationRids: [rid] })).integrations[rid].serviceProjectRoles.groups).toEqual(["analysts"]);
	const removed = await call("PUT", "/admin/integrations/roles/update", { integrationRid: rid, operation: "REMOVE", targets: { type: "groups", groups: ["analysts"] } });
	expect(removed.success.roles.groups).toEqual([]);
	expect((await call("PUT", "/v1/load/integrations-for-integration-rids", { integrationRids: [rid] })).integrations[rid].serviceProjectRoles.groups).toEqual([]);
	const schema = { id: "dispatch-schema", schema: { type: "observationSpec", observationSpec: { liveFields: [{ name: "position" }] } } };
	await call("PUT", "/v1/geotime/live/schema/register", { schema, destination: { namespace: destination } });
	const overridden = await call("PUT", "/admin/v1/geotime/live/schema/metadata/override", { schemaId: schema.id, namespace: destination, metadata: { owner: "operations" } });
	expect(overridden.success.schema.metadata.owner).toBe("operations");
	expect((await call("PUT", "/v1/load/schema", { schemaId: schema.id, namespace: destination })).schema.metadata.owner).toBe("operations");
	expect((await call("PUT", "/v1/delete/integration", { integrationRid: rid })).live.type).toBe("success");
});

