import { expect, test } from "bun:test";
import { pg } from "../db";
import service from "../services/ontology-scenarios-internal";
import actions from "../services/actions";

const call = async (path: string, input: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	return service.handle({ method: "POST", path: url.pathname, url, req: new Request(url, { method: "POST" }), body: async () => input });
};

test("preallocated scenarios persist, bulk resolve and delete metadata", async () => {
	const one = `ri.actions.main.scenario.${crypto.randomUUID()}`;
	const two = `ri.actions.main.scenario.${crypto.randomUUID()}`;
	const created = await call("/internal/scenarios/create-scenario-with-preallocated-rid", { scenarioRid: one, base: { branch: "master" } });
	expect(created?.status).toBe(200);
	const [stored] = await pg`select base from action_scenarios where scenario_rid = ${one}`;
	expect(stored.base).toEqual({ branch: "master" });
	const bulk = await call("/internal/scenarios/create-scenarios-with-preallocated-rid-and-resolve", { scenarioRids: [two] });
	expect(bulk?.status).toBe(200);
	expect((await bulk!.json()).forks[two].actionRids).toEqual([]);
	await pg`update action_scenarios set action_rids = ${["action-one"] as object} where scenario_rid = ${one}`;
	const resolved = await call("/internal/scenarios/resolve-scenario-forks", { scenarioRids: [one, two] });
	expect(resolved?.status).toBe(200);
	expect((await resolved!.json()).forks[one].actionRids).toEqual(["action-one"]);
	const url = new URL("http://localhost/actions/api/scenarios/resolve-scenario-forks");
	const publicForks = await actions.handle({ method: "POST", path: url.pathname, url, req: new Request(url), body: async () => ({ scenarioRids: [one] }) });
	expect(publicForks?.status).toBe(200);
	expect((await publicForks!.json()).forks[one].actionRids).toEqual(["action-one"]);
	const deleted = await call("/internal/scenarios/delete-scenarios-metadata", { scenarioRids: [one, two] });
	expect(deleted?.status).toBe(200);
	expect((await deleted!.json()).deletedScenarioRids.sort()).toEqual([one, two].sort());
	expect((await pg`select scenario_rid from action_scenarios where scenario_rid = ${one}`).length).toBe(0);
	expect((await call("/internal/scenarios/resolve-scenario-forks", { scenarioRids: [one] }))?.status).toBe(404);
});
