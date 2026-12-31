import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, currentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

type Json = Record<string, any>;
let member: CurrentUser;

beforeAll(async () => {
	await loadServices();
	const user = await createUser({ username: `pipe-member-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	member = { id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false };
});

const send = async (method: string, path: string, value?: unknown, user = currentUser()) => {
	const url = new URL(`http://localhost/eddie/api/pipelines-v2${path}`);
	const response = await userContext.run(user, () =>
		dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const call = async (method: string, path: string, value?: unknown): Promise<any> => {
	const response = await send(method, path, value);
	expect(response.status).toBe(200);
	return response.json();
};
const create = async (name: string) => {
	const created = await call("POST", "/create", { name });
	return { rid: created.pipeline.rid as string, main: created.initialSandbox.id as string, root: created.initialVersion.id as string };
};

test("downstream pipelines are the ones that read this pipeline's outputs", async () => {
	const upstream = await create("upstream");
	const reader = await create("reader");
	const unrelated = await create("unrelated");
	const output = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	expect(await call("GET", `/${upstream.rid}/downstream`)).toEqual({ downstreamPipelines: [] });
	await call("POST", `/${upstream.rid}/sandboxes/${upstream.main}/push`, { snapshot: { transforms: [], targets: [{ id: "out", datasetRid: output, input: "source" }] } });
	await call("POST", `/${reader.rid}/sandboxes/${reader.main}/push`, {
		snapshot: { transforms: [{ id: "filter", type: "filter", input: output }], targets: [], targetSettings: { objectTargetSettings: { ontologyRid: "ri.ontology.main.ontology.x" } } },
	});
	await call("POST", `/${unrelated.rid}/sandboxes/${unrelated.main}/push`, { snapshot: { transforms: [], targets: [{ id: "same-output", datasetRid: output }] } });
	expect((await call("GET", `/${upstream.rid}/downstream`)).downstreamPipelines).toEqual([
		{ pipelineRid: reader.rid, ontologyRid: "ri.ontology.main.ontology.x", isTrashedInCompass: false },
	]);
	expect((await call("GET", `/${reader.rid}/downstream`)).downstreamPipelines).toEqual([]);
});

test("session heartbeats are grouped by session with a type and a timestamp", async () => {
	const { rid, main } = await create("sessions");
	await call("POST", `/${rid}/sandboxes/${main}/session/one/session-heartbeat`, "EDITING");
	await call("POST", `/${rid}/sandboxes/${main}/session/two/session-heartbeat`, "VIEWING");
	const { heartbeats } = await call("GET", `/${rid}/sandboxes/${main}/session-heartbeats`);
	expect(Object.keys(heartbeats).sort()).toEqual(["one", "two"]);
	expect(heartbeats.one[0].type).toBe("EDITING");
	expect(Number.isNaN(Date.parse(heartbeats.one[0].timestamp))).toBe(false);
	expect(heartbeats.two[0].type).toBe("VIEWING");
});

test("schedules are keyed by the schedule rid the scheduler knows", async () => {
	const { rid, main } = await create("schedules");
	const request = { name: "nightly", trigger: { type: "never" }, action: { type: "runBuild", runBuild: { branch: "master", jobSpecSelections: [{ type: "single", single: { datasetRid: "ri.foundry.main.dataset.orders" } }] } } };
	const created = await call("PUT", `/${rid}/schedule/${main}`, request);
	const listed = await call("GET", `/${rid}/schedules/${main}`);
	expect(Object.keys(listed.schedules)).toEqual([created.schedules[0].rid]);
	expect((await call("GET", `/${rid}/schedules/other`)).schedules).toEqual({});
});

test("disowning a target returns the version id and refuses a stale version", async () => {
	const { rid, main } = await create("ownership");
	const first = await call("POST", `/${rid}/sandboxes/${main}/push`, { snapshot: { targets: [{ id: "a" }] } });
	const second = await call("POST", `/${rid}/sandboxes/${main}/push`, { snapshot: { targets: [{ id: "a" }, { id: "b" }] } });
	const stale = await call("POST", `/${rid}/sandboxes/${main}/versions/${first.newVersionId}/disown-targets`, { ontologyTargetsToDisown: ["a"] });
	expect(stale.type).toBe("error");
	expect(stale.error[0].type).toBe("versionIsNotLatestSavedOnSandbox");
	const staleReclaim = await send("POST", `/${rid}/sandboxes/${main}/versions/${first.newVersionId}/reclaim-ontology-targets`, { objectTypes: ["a"], linkTypes: [] });
	expect(staleReclaim.status).toBe(409);
	expect((await staleReclaim.json()).errorName).toBe("PipelineBuilder:SandboxEditConflict");
	const disowned = await call("POST", `/${rid}/sandboxes/${main}/versions/${second.newVersionId}/disown-targets`, { ontologyTargetsToDisown: ["a"] });
	expect(disowned.type).toBe("success");
	const version = await call("GET", `/${rid}/versions/${disowned.success}`);
	expect(version.snapshot.targets.map((target: Json) => [target.id, target.ownership ?? null])).toEqual([["a", "disowned"], ["b", null]]);
});

test("job groupings distinguish user groups from ungrouped targets", async () => {
	const { rid } = await create("groupings");
	const pipelineSnapshot = { targets: [{ id: "a" }, { id: "b" }, { id: "c" }], targetSettings: { jobGroupings: [{ id: "group", targets: ["a", "b", "gone"] }] } };
	expect((await call("POST", "/resolve-job-groupings", { pipelineRid: rid, pipelineSnapshot, backend: "Spark" })).jobGroupings).toEqual([
		{ type: "userDefined", userDefined: { jobGroupingId: "group", pipelineTargetIds: ["a", "b"] } },
		{ type: "backendDefault", backendDefault: { pipelineTargetIds: ["c"] } },
	]);
});

test("a push against an old version is refused instead of overwriting newer work", async () => {
	const { rid, main, root } = await create("conflict");
	const first = await call("POST", `/${rid}/sandboxes/${main}/push`, { currentVersionId: root, snapshot: { targets: [{ id: "kept" }] } });
	const stale = await send("POST", `/${rid}/sandboxes/${main}/push`, { currentVersionId: root, snapshot: { targets: [] } });
	expect(stale.status).toBe(409);
	expect((await stale.json()).errorName).toBe("PipelineBuilder:SandboxEditConflict");
	const info = await call("GET", `/${rid}/all-information`);
	expect(info.version.id).toBe(first.newVersionId);
	expect(info.snapshot.targets.map((target: Json) => target.id)).toEqual(["kept"]);
});

test("writes to an unknown sandbox are not acknowledged", async () => {
	const { rid } = await create("unknown sandbox");
	for (const action of ["push", "heartbeat", "unarchive", "hard-reset", "fast-forward", "rebase-v2", "fallback-branches", "timeline"])
		expect([action, (await send("POST", `/${rid}/sandboxes/missing/${action}`, {})).status]).toEqual([action, 404]);
});

test("reading a deleted or unknown pipeline does not create it", async () => {
	const { rid, main } = await create("deleted");
	await call("DELETE", `/${rid}/delete-pipeline-permamently`);
	expect((await send("GET", `/${rid}`)).status).toBe(404);
	expect((await send("GET", `/${rid}/sandboxes/get/all`)).status).toBe(404);
	expect((await send("POST", `/${rid}/sandboxes/${main}/push`, { snapshot: {} })).status).toBe(404);
	expect((await call("POST", "/get/by-rids", { rids: [rid] })).pipelines).toEqual({});
	expect((await call("POST", "/get/by-created-at", {})).pipelines.some((pipeline: Json) => pipeline.rid === rid)).toBe(false);
});

test("only an admin changes enrollment pipeline settings", async () => {
	const enrollment = `ri.multipass..enrollment.${crypto.randomUUID()}`;
	const newSettings = { pipelineSettings: { protectionsForPublishedSandboxes: { allowDirectPush: false } } };
	const refused = await send("POST", `/${enrollment}/enrollment-settings`, { newSettings }, member);
	expect(refused.status).toBe(403);
	expect((await call("GET", `/get/${enrollment}/enrollment-settings`)).newSettings.pipelineSettings.protectionsForPublishedSandboxes.allowDirectPush).toBe(true);
	await call("POST", `/${enrollment}/enrollment-settings`, { newSettings });
	expect((await call("GET", `/get/${enrollment}/enrollment-settings`)).newSettings).toEqual(newSettings);
});

test("a branch inherits fallback branches only when asked", async () => {
	const { rid, main } = await create("fallbacks");
	await call("POST", `/${rid}/sandboxes/${main}/fallback-branches`, { fallbackBranches: ["develop"] });
	const inheriting = await call("POST", `/${rid}/sandboxes/create-v3`, { name: "inherits", fromSandbox: main, inheritFallbackBranches: true });
	expect(inheriting.sandbox.fallbackBranches).toEqual(["develop"]);
	const plain = await call("POST", `/${rid}/sandboxes/create-v3`, { name: "plain", fromSandbox: main });
	expect(plain.sandbox.fallbackBranches).toEqual([]);
});

test("saved pipeline settings read back", async () => {
	const { rid } = await create("settings");
	const newSettings = { protectionsForPublishedSandboxes: { allowDirectPush: false } };
	await call("POST", `/${rid}/settings`, { currentVersion: "0", newSettings });
	expect(await call("GET", `/${rid}/settings`)).toEqual({ settings: newSettings });
	expect((await call("GET", `/${rid}/all-information`)).settings.settings).toEqual(newSettings);
});
