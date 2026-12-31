import { beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { moveEntities } from "../lib/ontology-permission-projects";
import { fallbackUser, userContext } from "../lib/current-user";
import migrationService from "../services/ontology-entities-migration";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(value ?? {}),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("migration permissions come from the caller and dependencies from the entity store", async () => {
	const permissions = await call("GET", "/migrate/getAdminMigrateEntitiesPermissions");
	expect(permissions.canMigrateEntities).toBe(true);
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		const url = new URL("http://localhost/ai-fde/api/migrate/getAdminMigrateEntitiesPermissions");
		const response = await migrationService.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
		if (!response) throw new Error("unhandled permission check");
		return response.json();
	});
	expect(denied.canMigrateEntities).toBe(false);
	const url = new URL("http://localhost/ontology-metadata/api/ontology/search/v0/objectTypes");
	const response = await dispatch(new Request(url, { method: "POST", body: JSON.stringify({ query: "flight", pageSize: 5 }) }), url, url.pathname);
	if (!response) throw new Error("unhandled object type search");
	const types = (await response.json()) as { objectTypes: { rid: string }[] };
	const rid = types.objectTypes[0].rid;
	const dependencies = await call("POST", "/migrate/getEntityDependencies", { objectTypeRids: [rid, "ri.ontology.main.object-type.nothing"] });
	expect(dependencies.entityDependencies[rid].datasetRids.length).toBe(1);
	expect(dependencies.entityDependencies["ri.ontology.main.object-type.nothing"].datasetRids).toEqual([]);
	const other = await call("POST", "/migrate/getEntityDependencies", { objectTypeRids: ["ri.ontology.main.object-type.nothing"] });
	expect(other.entityDependencies["ri.ontology.main.object-type.nothing"].datasetRids).toEqual([]);
});

test("unsupported cross-ontology writes reject rather than pretending to migrate", async () => {
	for (const [method, path, input] of [
		["PUT", "/migrate/actionTypes", { actionTypeRids: ["ri.ontology.main.action-type.test"] }],
		["POST", "/migrate/adminOffboardOntologyEntities", { objectTypeRids: ["ri.ontology.main.object-type.flights"] }],
		["POST", "/migrate/defaultToPrivate", { targetNamespace: "ri.compass.main.folder.test" }],
		["POST", "/migrate/ontologyEntities", { sourceOntology: "ri.ontology.main.ontology.fossantir", targetOntology: "missing", objectTypeRids: ["ri.ontology.main.object-type.flights"] }],
		["POST", "/migrate/organizationEntities", { sourceOntology: "ri.ontology.main.ontology.fossantir", targetOntology: "missing", organizationRids: ["missing"] }],
	] as const) {
		const url = new URL(`http://localhost/ai-fde/api${path}`);
		const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), url, url.pathname);
		expect(response?.status).toBe(400);
		expect((await response?.json()).errorName).toBe("Default:InvalidArgument");
	}
});

test("entity organizations and migration status follow moved entities", async () => {
	const rid = `ri.ontology.main.object-type.migrate-${crypto.randomUUID()}`;
	const project = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const before = await call("PUT", "/migrate/migrationStatus", { objectTypeRids: [rid] });
	expect(before.entityLocations[rid]).toBeNull();
	await moveEntities({ [project]: [rid] });
	const after = await call("PUT", "/migrate/migrationStatus", { objectTypeRids: [rid] });
	expect(after.entityLocations[rid].projectRid).toBe(project);
	const actionRid = `ri.ontology.main.action-type.${crypto.randomUUID()}`;
	const org = "ri.multipass..organization.test";
	await kvSet("action-type-organizations", actionRid, [org]);
	const organizations = await call("POST", "/migrate/getEntitiesWithOrganizationsInDefaultOntology", { actionTypeRids: [actionRid] });
	expect(organizations.entities[actionRid]).toEqual([org]);
});
