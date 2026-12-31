import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("saved and temporary scenarios expose immutable versions through the scenario store", async () => {
	const saved = await call("/opus-server/api/scenarios/v2/versioned", "POST", { name: "baseline", actions: [] });
	const draft = await call("/opus-server/api/scenarios/v2/versioned/temporary", "POST", { actions: [] });
	const path = `/opus-server/api/scenario/v2/versioned/${draft.versionedScenarioRid}`;
	expect((await call(`/opus-server/api/scenario/v2/versioned/${saved.versionedScenarioRid}`, "GET")).versionedScenario).toMatchObject({ latest: saved.scenarioRid, temporary: false, name: "baseline" });
	expect((await call(path, "GET")).versionedScenario).toMatchObject({ latest: draft.scenarioRid, temporary: true });
	const promoted = await call("/opus-server/api/scenarios/v2/versioned/temporary/save", "POST", { versionedScenarioRid: draft.versionedScenarioRid, name: "promoted", parentRid: "ri.compass.main.folder.scenarios" });
	expect(promoted).toEqual(draft);
	expect((await call(path, "GET")).versionedScenario).toMatchObject({ latest: draft.scenarioRid, temporary: false, name: "promoted", parentRid: "ri.compass.main.folder.scenarios" });
	const newer = await call(path, "POST", { actions: [{ type: "example" }] });
	expect(newer.scenarioRid).not.toBe(draft.scenarioRid);
	expect((await call(path, "GET")).versionedScenario).toMatchObject({ latest: newer.scenarioRid, temporary: false, name: "promoted" });
	expect((await call(`/opus-server/api/scenarios/v2/scenario/${draft.scenarioRid}`, "GET")).scenario.actions).toEqual([]);
	expect((await call(`/opus-server/api/scenarios/v2/scenario/${newer.scenarioRid}`, "GET")).scenario.actions).toEqual([{ type: "example" }]);
	expect((await call(`/opus-server/api/scenario/v2/versioned/${saved.versionedScenarioRid}`, "GET")).versionedScenario.latest).toBe(saved.scenarioRid);
	const again = await call("/opus-server/api/scenarios/v2/versioned/temporary/save", "POST", { versionedScenarioRid: draft.versionedScenarioRid, name: "renamed" });
	expect(again.scenarioRid).toBe(newer.scenarioRid);
	expect((await call(path, "GET")).versionedScenario).toMatchObject({ latest: newer.scenarioRid, name: "renamed", parentRid: "ri.compass.main.folder.scenarios" });
});

test("versioned scenario routes reject unknown rids and malformed saves", async () => {
	const fetchRaw = async (path: string, method: string, payload?: unknown) => {
		const url = new URL(`http://localhost${path}`);
		const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
		return response as Response;
	};
	const missing = await fetchRaw("/opus-server/api/scenario/v2/versioned/ri.opus.main.versioned-scenario.none", "GET");
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toContain("VersionedScenarioNotFound");
	expect((await fetchRaw("/opus-server/api/scenarios/v2/versioned/temporary/save", "POST", { versionedScenarioRid: "ri.opus.main.versioned-scenario.none" })).status).toBe(404);
	expect((await fetchRaw("/opus-server/api/scenarios/v2/versioned/temporary/save", "POST", {})).status).toBe(400);
	const created = await call("/opus-server/api/scenarios/v2/versioned", "POST", { name: "kept", actions: [{ type: "a" }] });
	const reread = await call(`/opus-server/api/scenario/v2/versioned/${created.versionedScenarioRid}`, "GET");
	expect(reread.versionedScenario.latest).toBe(created.scenarioRid);
});
