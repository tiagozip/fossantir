import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { files, type Resource, resources, schemas } from "../lib/store";
import { appendRecords, registerStream, removeStream } from "../lib/streams";
import { defineMaterialization, removeMaterialization } from "../lib/stream-materialize";
import { removeJob } from "../lib/stream-transforms";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const victimProject = `ri.compass.main.folder.sw-v-${suffix}`;
const victimDataset = `ri.foundry.main.dataset.sw-v-${suffix}`;
const victimView = `ri.stream-catalog.main.view.sw-v-${suffix}`;
const attackerProject = `ri.compass.main.folder.sw-a-${suffix}`;
const attackerDataset = `ri.foundry.main.dataset.sw-a-${suffix}`;
const attackerView = `ri.stream-catalog.main.view.sw-a-${suffix}`;
const attackerSink = `ri.foundry.main.dataset.sw-sink-${suffix}`;
const attackerSinkView = `ri.stream-catalog.main.view.sw-sink-${suffix}`;

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let victim: CurrentUser;
let attacker: CurrentUser;
let viewer: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const resource = (
	rid: string,
	type: Resource["type"],
	parent: string | null,
	createdBy: string,
) => {
	const at = new Date().toISOString();
	resources.push({
		rid,
		name: rid.split(".").pop() as string,
		type,
		parent,
		createdBy,
		createdAt: at,
		updatedAt: at,
	});
};

const stream = (datasetRid: string, viewRid: string, createdBy: string) =>
	registerStream({
		datasetRid,
		branch: "master",
		viewRid,
		createdBy,
		createdAt: new Date().toISOString(),
		isActive: true,
		settings: {},
	});

const call = async (
	user: CurrentUser,
	method: string,
	path: string,
	data?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(
		user,
		async () =>
			(await dispatch(req, url, url.pathname)) ??
			new Response("{}", { status: 200 }),
	);
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const v = await createUser({ username: `sw-victim-${suffix}`, isAdmin: false });
	const a = await createUser({ username: `sw-attacker-${suffix}`, isAdmin: false });
	const r = await createUser({ username: `sw-viewer-${suffix}`, isAdmin: false });
	victim = as(v);
	attacker = as(a);
	viewer = as(r);
	resource(victimProject, "compass-project", "ri.compass.main.folder.0", v.id);
	resource(victimDataset, "dataset", victimProject, v.id);
	resource(attackerProject, "compass-project", "ri.compass.main.folder.0", a.id);
	resource(attackerDataset, "dataset", attackerProject, a.id);
	resource(attackerSink, "dataset", attackerProject, a.id);
	schemas.push({
		datasetRid: victimDataset,
		branchId: "master",
		fields: [
			{ name: "key", type: "STRING", nullable: true },
			{ name: "secret", type: "STRING", nullable: true },
		],
	});
	state.roleGrants[victimProject] = [
		{ role: "compass:manage", principal: { type: "USER", id: v.id } },
		{ role: "compass:view", principal: { type: "USER", id: r.id } },
	];
	state.roleGrants[attackerProject] = [
		{ role: "compass:manage", principal: { type: "USER", id: a.id } },
	];
	stream(victimDataset, victimView, v.id);
	stream(attackerDataset, attackerView, a.id);
	stream(attackerSink, attackerSinkView, a.id);
	appendRecords(victimView, 0, [{ key: "k1", secret: "launch-codes" }]);
	await loadServices();
});

afterAll(async () => {
	await removeMaterialization(`steal-${suffix}`).catch(() => undefined);
	await removeMaterialization(`inject-${suffix}`).catch(() => undefined);
	await removeJob(`job-${suffix}`).catch(() => undefined);
	for (const view of [victimView, attackerView, attackerSinkView])
		removeStream(view);
	for (const rid of [victimDataset, attackerDataset, attackerSink]) {
		for (let i = files.length - 1; i >= 0; i--)
			if (files[i].datasetRid === rid) files.splice(i, 1);
	}
	delete state.roleGrants[victimProject];
	delete state.roleGrants[attackerProject];
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a materialization may not read a stream the caller cannot read", async () => {
	const response = await call(
		attacker,
		"POST",
		"/stream-worker/api/materializations",
		{
			id: `steal-${suffix}`,
			source: victimView,
			datasetRid: attackerDataset,
			mode: "append",
		},
	);
	expect(response.status).toBeGreaterThanOrEqual(400);
	const copied = files.filter(
		(file) =>
			file.datasetRid === attackerDataset &&
			file.path.startsWith(`materialized/steal-${suffix}/`),
	);
	expect(copied).toHaveLength(0);
});

test("a materialization may not write a dataset the caller may only read", async () => {
	const response = await call(
		viewer,
		"POST",
		"/stream-worker/api/materializations",
		{
			id: `inject-${suffix}`,
			source: victimView,
			datasetRid: victimDataset,
			mode: "append",
		},
	);
	expect(response.status).toBeGreaterThanOrEqual(400);
});

test("a transform job may not read a stream the caller cannot read", async () => {
	const response = await call(attacker, "POST", "/stream-worker/api/transforms", {
		id: `job-${suffix}`,
		source: victimView,
		sink: attackerSinkView,
	});
	expect(response.status).toBeGreaterThanOrEqual(400);
});

test("a victim's own materialization still works", async () => {
	const response = await call(
		victim,
		"POST",
		"/stream-worker/api/materializations",
		{
			id: `own-${suffix}`,
			source: victimView,
			datasetRid: victimDataset,
			mode: "append",
		},
	);
	expect(response.status).toBe(200);
	await userContext.run(victim, () => removeMaterialization(`own-${suffix}`));
});

test("another user can neither see nor delete a materialization", async () => {
	const id = `owned-${suffix}`;
	const created = await call(victim, "POST", "/stream-worker/api/materializations", {
		id,
		source: victimView,
		datasetRid: victimDataset,
		mode: "append",
	});
	expect(created.status).toBe(200);
	const listed = (await (
		await call(attacker, "GET", "/stream-worker/api/materializations")
	).json()) as { values: { id: string }[] };
	expect(listed.values.map((value) => value.id)).not.toContain(id);
	const removed = await call(
		attacker,
		"DELETE",
		`/stream-worker/api/materializations/${id}`,
	);
	expect(removed.status).toBe(403);
	const own = (await (
		await call(victim, "GET", `/stream-worker/api/materializations/${id}/status`)
	).json()) as { id: string };
	expect(own.id).toBe(id);
	await userContext.run(victim, () => removeMaterialization(id));
});

test("a materialization id cannot wipe the shared spec store", async () => {
	const id = `kept-${suffix}`;
	await userContext.run(victim, () =>
		defineMaterialization({
			id,
			source: victimView,
			datasetRid: victimDataset,
			mode: "append",
		}),
	);
	const attempt = await call(
		attacker,
		"POST",
		"/stream-worker/api/materializations",
		{
			id: "specs",
			source: attackerView,
			datasetRid: attackerDataset,
			mode: "append",
		},
	);
	if (attempt.status === 200)
		await call(attacker, "DELETE", "/stream-worker/api/materializations/specs");
	const stored = await kvGet<{ entries: [string, unknown][] }>(
		"stream-materializations",
		"specs",
	);
	expect(stored?.entries.map(([key]) => key)).toContain(id);
	await userContext.run(victim, () => removeMaterialization(id));
});
