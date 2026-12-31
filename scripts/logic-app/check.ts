import { strict as assert } from "node:assert";

const root = "http://localhost:5455";
const request = async (
	path: string,
	body?: unknown,
	method = body ? "POST" : "GET",
) => {
	const response = await fetch(`${root}${path}`, {
		method,
		headers: { "content-type": "application/json" },
		body: body ? JSON.stringify(body) : undefined,
	});
	assert.equal(response.status, 200);
	return response.json();
};
const created = await request("/eddie/api/logic/create", {
	name: "Saved contract check",
	parentFolder: "ri.compass.main.folder.proj-demo",
});
const base = `/eddie/api/logic/${created.logic.rid}`;
const sandbox = created.initialSandbox.id;
const draftPath = `/eddie/api/logic-work-state/${created.logic.rid}/${sandbox}`;
assert.equal(await request(draftPath), null);
const state = {
	snapshot: { functions: [] },
	display: { displayPerFunction: {} },
	tests: { testsPerFunction: {} },
	config: { test: true },
};
const draft = await request(draftPath, { logicWorkState: state });
assert.ok(draft.stateVersion);
assert.deepEqual((await request(draftPath)).logicWorkState, state);
await request(draftPath, undefined, "DELETE");
assert.equal(await request(draftPath), null);
const before = await request(`${base}/sandboxes/${sandbox}/latest`);
const saved = await request(`${base}/sandboxes/${sandbox}/push`, {
	snapshot: state.snapshot,
	display: state.display,
	tests: state.tests,
	config: state.config,
});
const after = await request(`${base}/sandboxes/${sandbox}/latest`);
assert.equal(after.version.id, saved.newVersionId);
assert.notEqual(after.version.id, before.version.id);
assert.deepEqual(after.configuration, state.config);
assert.equal(
	(await request(`${base}/versions/${before.version.id}`)).configuration.test,
	undefined,
);
assert.equal(
	(await request(`${base}/versions/${saved.newVersionId}/history`)).versions
		.length,
	2,
);
assert.equal(
	(await request(`${base}/sandboxes/get/all`)).sandboxes[0].backingBranch,
	"master",
);
assert.ok(Number.isFinite(Date.parse(after.version.attribution.time)));
assert.deepEqual(
	await request(
		`/eddie-logic-executor/api/telemetry/get-executions-page-for-function/${created.logic.rid}/function`,
		{},
	),
	{ executions: [] },
);
console.log(
	"logic create, drafts, version snapshots, history and run list passed",
);
