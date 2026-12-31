import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const request = (url: URL, method: string, input?: unknown) => dispatch(new Request(url, {
	method,
	headers: { "content-type": "application/json" },
	body: input === undefined ? undefined : JSON.stringify(input),
}), url, url.pathname);

test("persist migration phases and clear a migration", async () => {
	const rid = `ri.archetype.main.workflow.${crypto.randomUUID()}`;
	const path = `/taurus/api/migration/${rid}`;
	const url = new URL(`http://localhost${path}`);
	const call = async (method: string, input?: unknown) => {
		const response = await request(url, method, input);
		if (!response) throw new Error(`Unhandled ${method} ${path}`);
		expect(response.status).toBe(200);
		return response.json();
	};
	expect(await call("GET")).toBeNull();
	const premature = await request(url, "PUT", { type: "completeMigration", completeMigration: {} });
	expect(premature?.status).toBe(409);
	expect(await call("GET")).toBeNull();
	const config = { destinationFolderRid: "ri.compass.main.folder.destination" };
	const otherPath = `/taurus/api/migration/ri.archetype.main.workflow.${crypto.randomUUID()}`;
	const otherUrl = new URL(`http://localhost${otherPath}`);
	const other = async (method: string, input?: unknown) => {
		const response = await request(otherUrl, method, input);
		if (!response) throw new Error(`Unhandled ${method} ${otherPath}`);
		expect(response.status).toBe(200);
		return response.json();
	};
	await other("PUT", { type: "initiateMigration", initiateMigration: { config: { destinationFolderRid: "other-folder" } } });
	await call("PUT", { type: "initiateMigration", initiateMigration: { config, createdOutputDatasetRids: [] } });
	expect((await call("GET")).migration).toMatchObject({ config, state: { type: "initiatedMigration" } });
	const target = { taurusWorkflowRid: "ri.taurus.main.workflow.target" };
	await call("PUT", { type: "migrateWorkflowConfiguration", migrateWorkflowConfiguration: target });
	expect((await call("GET")).migration).toEqual({ config, state: { type: "migratedWorkflowConfiguration", migratedWorkflowConfiguration: target } });
	for (const [type, phase] of [
		["migrateRuleEditor", "migratedRuleEditor"],
		["cleanModuleLinks", "cleanedModuleLinks"],
		["completeMigration", "completedMigration"],
	]) {
		const details = { resultRid: `ri.taurus.main.workflow.${type}` };
		await call("PUT", { type, [type]: details });
		expect((await call("GET")).migration).toEqual({ config, state: { type: phase, [phase]: details } });
		expect(await kvGet("taurus-migrations", rid)).toMatchObject({ migration: { state: { type: phase } } });
	}
	expect(await call("DELETE")).toBeNull();
	expect(await kvGet("taurus-migrations", rid)).toBeUndefined();
	expect(await call("GET")).toBeNull();
	expect((await other("GET")).migration.config.destinationFolderRid).toBe("other-folder");
	await other("DELETE");
});
