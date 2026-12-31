import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FOSSANTIR_VERTEX_DB = join(tmpdir(), `vertex-access-${crypto.randomUUID()}.sqlite`);
const { loadServices } = await import("../router");
const { accessFixture } = await import("./access-fixture");
const { state } = await import("../lib/compass-state");

const fixture = await accessFixture("vertex");
const { owner, other, admin, call, suffix } = fixture;
const project = fixture.project("graphs", owner);
const base = "/opus-server/api/graph/v2";
const scenarios = "/opus-server/api/scenarios/v2";
let graphRid = "";

beforeAll(async () => {
	await loadServices();
	graphRid = (await call(owner, "POST", `${base}/graph`, { name: `graph-${suffix}`, parentFolderRid: project, graphState: {}, subGraphs: { root: {} } })).data.graphRid;
});

afterAll(() => {
	fixture.cleanup();
	rmSync(process.env.FOSSANTIR_VERTEX_DB as string, { force: true });
});

test("graph pointers in a private project are hidden from other users", async () => {
	const created = await call(owner, "POST", `${base}/pointer`, { graphRid, projectRid: project, name: "secret pointer", subject: { objectRid: `object-${suffix}` } });
	const rid = created.data.graphPointer.graphPointerRid;
	expect((await call(owner, "GET", `${base}/pointer/${rid}`)).data.name).toBe("secret pointer");
	expect(Object.keys((await call(owner, "POST", `${base}/pointers`, [rid])).data.graphPointers)).toEqual([rid]);
	expect((await call(owner, "GET", `${base}/pointer/${rid}/history`)).data.graphs).toHaveLength(1);

	expect((await call(other, "GET", `${base}/pointer/${rid}`)).status).toBe(403);
	expect((await call(other, "GET", `${base}/pointer/${rid}/history`)).status).toBe(403);
	expect((await call(other, "GET", `${base}/pointer/${rid}/graph`)).status).toBe(403);
	expect((await call(other, "POST", `${base}/pointers`, [rid])).data.graphPointers).toEqual({});
	expect((await call(other, "GET", `${base}/pointer/object/object-${suffix}`)).data.graphPointers).toEqual([]);
});

test("the saved view of a private graph can only be read or replaced with access to that graph", async () => {
	const view = { graphRid, selection: ["root"] };
	expect((await call(owner, "PUT", `${base}/state/${suffix}`, view)).status).toBe(204);
	expect((await call(other, "GET", `${base}/state/${suffix}`)).status).toBe(403);
	expect((await call(other, "PUT", `${base}/state/${suffix}`, { selection: [] })).status).toBe(403);
	expect((await call(owner, "GET", `${base}/state/${suffix}`)).data).toEqual(view);
});

test("a scenario and its runs can only be overwritten by their creator or an admin", async () => {
	const { scenario } = (await call(owner, "POST", `${scenarios}/scenario`, { scenario: { name: "original" } })).data;
	const forged = { scenario: { scenarioRid: scenario.scenarioRid, name: "forged" } };
	expect((await call(other, "POST", `${scenarios}/scenario/save`, forged)).status).toBe(403);
	expect((await call(owner, "GET", `${scenarios}/scenario/${scenario.scenarioRid}`)).data.scenario.name).toBe("original");
	expect((await call(owner, "POST", `${scenarios}/scenario/save`, { scenario: { ...scenario, name: "renamed" } })).data.scenario.name).toBe("renamed");
	expect((await call(admin, "POST", `${scenarios}/scenario/save`, { scenario: { ...scenario, name: "admin", createdBy: other.id } })).status).toBe(200);
	expect((await call(other, "POST", `${scenarios}/scenario/save`, forged)).status).toBe(403);

	const { scenarioRun } = (await call(owner, "POST", `${scenarios}/run`, { scenarioRid: scenario.scenarioRid })).data;
	expect((await call(other, "POST", `${scenarios}/run/save`, { scenarioRun: { ...scenarioRun, domains: { a: 1 }, createdBy: other.id } })).status).toBe(403);
	expect((await call(admin, "POST", `${scenarios}/run/save`, { scenarioRun: { ...scenarioRun, createdBy: other.id } })).data.scenarioRun.createdBy).toBe(owner.id);
	const fresh = await call(other, "POST", `${scenarios}/run/save`, { scenarioRun: { scenarioRid: scenario.scenarioRid, createdBy: owner.id } });
	expect(fresh.data.scenarioRun.createdBy).toBe(other.id);
});

test("a viewer can duplicate a graph into their own project but not into the one they only view", async () => {
	const created = await call(owner, "POST", `${base}/pointer`, { graphRid, projectRid: project, name: "duplicated pointer", subject: { objectRid: `duplicated-${suffix}` } });
	const pointerRid = created.data.graphPointer.graphPointerRid;
	const own = fixture.project("viewer", other);
	const copy = (name: string, parentFolderRid: string) => ({ name: `${name}-${suffix}`, parentFolderRid, graphState: {}, subGraphs: { root: {} } });
	for (const source of [graphRid, pointerRid])
		expect((await call(other, "POST", `${base}/graph/${source}/duplicate`, copy("stolen", own))).status).toBe(403);
	state.roleGrants[project].push({ role: "compass:view", principal: { type: "USER", id: other.id } });
	expect((await call(other, "POST", `${base}/graph/${graphRid}/duplicate`, copy("own", own))).status).toBe(200);
	expect((await call(other, "POST", `${base}/graph/${pointerRid}/duplicate`, copy("own pointer", own))).status).toBe(200);
	expect((await call(other, "POST", `${base}/graph/${graphRid}/duplicate`, copy("intruder", project))).status).toBe(403);
	expect((await call(other, "PUT", `${base}/graph/${graphRid}`, copy("intruder", project))).status).toBe(403);
});
