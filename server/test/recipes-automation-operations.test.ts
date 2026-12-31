import { expect, test } from "bun:test";
import recipes from "../services/recipes";
import flow from "../services/flow";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/recipes/api${path}`);
	const response = await recipes.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: response.status === 204 ? null : await response.json() };
};

test("workflow automation capabilities, migration, pause and history use workflow state", async () => {
	const name = `migration-${crypto.randomUUID()}`;
	const created = await call("PUT", "/workflow/create", { name, schedule: { type: "manual" }, units: [{ type: "notification", notification: { recipients: ["user-a"] } }] });
	expect(created.status).toBe(200);
	const rid = created.body.workflow.rid;
	const capabilities = await call("GET", "/recipeCapabilities");
	expect(capabilities.body.capabilities).toContain("notification");
	const orgs = await call("GET", "/workflow/allowedOrganizations");
	expect(orgs.body.allowedOrganizationRids).toContain(created.body.workflow.metadata.organization);
	expect((await call("GET", `/workflow/${rid}/checkCanMigrateToAutomate`)).body.canMigrate).toBe(true);
	const migrated = await call("POST", `/workflow/${rid}/migrateToAutomation`, { name: "Migrated flow" });
	expect(migrated.status).toBe(200);
	const flowUrl = new URL(`http://localhost/flow/api/flows/${migrated.body.automationRid}`);
	const found = await flow.handle({ method: "GET", path: flowUrl.pathname, url: flowUrl, req: new Request(flowUrl), body: async () => ({}) });
	expect((await found?.json()).graph.nodes[0].type).toBe("notification");
	expect((await call("GET", `/workflow/${rid}/changeHistory`)).body.map((change: { type: string }) => change.type)).toContain("migratedToAutomation");
	const changes = await call("POST", "/workflow/batch/changeHistory", { rids: [rid] });
	expect(changes.body.historiesByRid[rid].length).toBeGreaterThan(1);
	expect((await call("GET", `/workflow/${rid}/history`)).body).toEqual([]);
	expect((await call("PUT", `/workflow/${rid}/pause`, true)).status).toBe(204);
	expect((await call("GET", `/workflow/${rid}`)).body.workflow.metadata.isPaused).toBe(true);
	expect((await call("PUT", `/workflow/${rid}/pause`, { isPaused: false })).status).toBe(204);
	expect((await call("GET", `/workflow/${rid}`)).body.workflow.metadata.isPaused).toBe(false);
});
