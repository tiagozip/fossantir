import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";
import service, { scenarios } from "../services/actions";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost/actions/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const res = await dispatch(req, url, url.pathname);
	expect(res?.status).toBe(200);
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res.json();
};
const edit = (city: string) => ({ actionTypeRid: "ri.actions.main.action-type.modify-airports", parameters: {
	"ri.actions.main.parameter.modify-airports.objectRid": "ri.phonograph2-objects.main.object.airports.JFK",
	"ri.actions.main.parameter.modify-airports.city": city,
} });

test("scenario changes, forks and conflicts follow recorded action history", async () => {
	const { scenarioRid } = await call("POST", "/scenarios/create-scenario");
	const { actionRid } = await call("POST", "/actions/async", { ...edit("Scenario city"), scenarioRid });
	const entities = await call("POST", "/scenarios/get-scenario-edited-entities", { scenarioRid, entityTypeRid: { type: "objectTypeRid", objectTypeRid: "ri.ontology.main.object-type.airports" } });
	expect(entities.data.objectRids).toEqual(["ri.phonograph2-objects.main.object.airports.JFK"]);
	const changes = await call("POST", "/scenarios/get-scenario-entity-changes", { scenarioRid });
	expect(changes.changes[0].after.city).toBe("Scenario city");
	const forks = await call("POST", "/scenarios/resolve-scenario-forks", { scenarioRids: [scenarioRid] });
	expect(forks.forks[scenarioRid].actionRids).toEqual([actionRid]);
	expect(forks.forks[scenarioRid].editedEntityTypes).toEqual(["ri.ontology.main.object-type.airports"]);
	const [persisted] = await pg`select action_rids from action_scenarios where scenario_rid = ${scenarioRid}`;
	expect(persisted.action_rids).toEqual([actionRid]);
	const singular = await call("POST", "/scenarios/resolve-scenario-forks", { scenarioRid });
	expect(singular.forks[scenarioRid].scenarioRid).toBe(scenarioRid);
	expect((await call("POST", "/scenarios/get-conflicting-objects", { scenarioRid })).conflictingObjects).toEqual([]);
	await Bun.sleep(5);
	await call("POST", "/actions/async", edit("Outside city"));
	const conflicts = await call("POST", "/scenarios/get-conflicting-objects", { scenarioRid });
	expect(conflicts.conflictingObjects).toEqual([{ objectTypeRid: "ri.ontology.main.object-type.airports", primaryKey: { code: "JFK" } }]);
	await Bun.sleep(5);
	const rebased = await call("POST", `/scenarios/${scenarioRid}/rebase`);
	expect(rebased.rebasedAt).toBeString();
	expect((await call("POST", "/scenarios/get-conflicting-objects", { scenarioRid })).conflictingObjects).toEqual([]);
	scenarios.delete(scenarioRid);
	expect(await call("POST", "/scenarios/resolve-scenario-forks", { scenarioRids: [scenarioRid] })).toEqual(forks);
});

test("fork resolution reads persisted scenarios after memory eviction and rejects missing scenarios", async () => {
	const first = await call("POST", "/scenarios/create-scenario");
	const second = await call("POST", "/scenarios/create-scenario");
	const scenarioRids = [first.scenarioRid, second.scenarioRid];
	const selected = await call("POST", "/scenarios/resolve-scenario-forks", { scenarioRids: [second.scenarioRid], scenarioRid: first.scenarioRid });
	expect(Object.keys(selected.forks)).toEqual([second.scenarioRid]);
	for (const rid of scenarioRids) scenarios.delete(rid);
	const forks = await call("POST", "/scenarios/resolve-scenario-forks", { scenarioRids });
	expect(Object.keys(forks.forks).sort()).toEqual(scenarioRids.sort());
	for (const rid of scenarioRids) expect(forks.forks[rid]).toEqual({ scenarioRid: rid, actionRids: [], editedEntityTypes: [] });
	await pg`delete from action_scenarios where scenario_rid = ${first.scenarioRid}`;
	const url = new URL("http://localhost/actions/api/scenarios/resolve-scenario-forks");
	const missing = await service.handle({ method: "POST", path: url.pathname, url, req: new Request(url, { method: "POST" }), body: async () => ({ scenarioRids: [first.scenarioRid] }) });
	expect(missing?.status).toBe(404);
	if (!missing) throw new Error("missing scenario route not handled");
	expect((await missing.json()).errorName).toBe("OntologyScenariosService:ScenarioNotFound");
	const mixed = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scenarioRids: [second.scenarioRid, first.scenarioRid] }) }), url, url.pathname);
	expect(mixed?.status).toBe(404);
	expect(await mixed?.json()).toMatchObject({ errorName: "OntologyScenariosService:ScenarioNotFound" });
	expect((await call("POST", "/scenarios/resolve-scenario-forks", { scenarioRids: [second.scenarioRid] })).forks[second.scenarioRid].actionRids).toEqual([]);
	for (const input of [{ scenarioRids: "bad" }, { scenarioRids: [null] }, { scenarioRid: "" }]) {
		const invalid = await service.handle({ method: "POST", path: url.pathname, url, req: new Request(url, { method: "POST" }), body: async () => input });
		expect(invalid?.status).toBe(400);
	}
	const persistedActionRid = `ri.actions.main.action.${crypto.randomUUID()}`;
	await pg`update action_scenarios set action_rids = ${[persistedActionRid] as object} where scenario_rid = ${second.scenarioRid}`;
	const repeated = await call("POST", "/scenarios/resolve-scenario-forks", { scenarioRids: [second.scenarioRid, second.scenarioRid] });
	expect(Object.keys(repeated.forks)).toEqual([second.scenarioRid]);
	expect(repeated.forks[second.scenarioRid].actionRids).toEqual([persistedActionRid]);
	await pg`update action_scenarios set action_rids = ${[] as object} where scenario_rid = ${second.scenarioRid}`;
	expect((await call("POST", "/scenarios/resolve-scenario-forks", { scenarioRids: [second.scenarioRid] })).forks[second.scenarioRid].actionRids).toEqual([]);
	expect((await call("POST", "/scenarios/resolve-scenario-forks", { scenarioRids: [] })).forks).toEqual({});
});
