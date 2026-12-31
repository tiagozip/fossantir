import { afterAll, beforeAll, expect, test } from "bun:test";
import {
	createOrganization,
	setOrganizationMembers,
} from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, resources } from "../lib/store";
import { appendRecords, removeStream, streamByView } from "../lib/streams";
import { dispatch, loadServices } from "../router";
import { upgradeStreamProxy } from "../services/foundry-stream-proxy";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.sv-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.sv-a-${suffix}`;
const projectB = `ri.compass.main.folder.sv-b-${suffix}`;
const datasetB = `ri.foundry.main.dataset.sv-b-${suffix}`;
let alice: CurrentUser;
let bob: CurrentUser;
let viewA = "";
let viewB = "";

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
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
	const response = await userContext.run(user, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.text() };
};

const addDataset = (rid: string, project: string, owner: string) => {
	const at = new Date().toISOString();
	resources.push({
		rid: project,
		name: project.split(".").pop() as string,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: owner,
		createdAt: at,
		updatedAt: at,
	});
	resources.push({
		rid,
		name: rid.split(".").pop() as string,
		type: "dataset",
		parent: project,
		createdBy: owner,
		createdAt: at,
		updatedAt: at,
	});
	branches.push({
		id: "master",
		rid: `${rid}.branch`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: at,
	});
};

beforeAll(async () => {
	await loadServices();
	const a = await createUser({ username: `sv-alice-${suffix}` });
	const b = await createUser({ username: `sv-bob-${suffix}` });
	alice = as(a);
	bob = as(b);
	const orgA = createOrganization(`sv-org-a-${suffix}`);
	const orgB = createOrganization(`sv-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	addDataset(datasetA, projectA, a.id);
	addDataset(datasetB, projectB, b.id);
	const createdA = await call(alice, "POST", "/stream-catalog/api/catalog/streams", {
		datasetRid: datasetA,
	});
	expect(createdA.status).toBe(200);
	viewA = JSON.parse(createdA.body).viewRid;
	const createdB = await call(bob, "POST", "/stream-catalog/api/catalog/streams", {
		datasetRid: datasetB,
	});
	viewB = JSON.parse(createdB.body).viewRid;
	appendRecords(viewA, 0, [{ secret: `alice-${suffix}` }]);
});

afterAll(() => {
	for (const view of [viewA, viewB]) if (streamByView(view)) removeStream(view);
});

test("another org cannot read a stream view by its view rid", async () => {
	const own = await call(alice, "GET", `/stream-catalog/api/catalog/streams/views/${viewA}`);
	expect(own.status).toBe(200);
	const foreign = await call(bob, "GET", `/stream-catalog/api/catalog/streams/views/${viewA}`);
	expect(foreign.status).toBe(404);
	expect(foreign.body).not.toContain(datasetA);
	const bundle = await call(bob, "GET", `/stream-catalog/api/catalog/streams/views/${viewA}/readBundle`);
	expect(bundle.status).toBe(404);
});

test("another org cannot reset, deactivate or reconfigure a stream by its view rid", async () => {
	const reset = await call(bob, "POST", `/stream-catalog/api/catalog/streams/views/${viewA}/reset/topic`);
	expect(reset.status).toBe(404);
	const off = await call(bob, "POST", `/stream-catalog/api/catalog/stream/views/${viewA}/active/false`);
	expect(off.status).toBe(404);
	const settings = await call(bob, "PUT", `/stream-catalog/api/catalog/streams/views/${viewA}`, { partitions: 9 });
	expect(settings.status).toBe(404);
	expect(streamByView(viewA)?.isActive).toBe(true);
	const records = await call(alice, "GET", `/stream-proxy/api/streams/${datasetA}/branches/master/records`);
	expect(records.body).toContain(`alice-${suffix}`);
});

test("another org cannot wire a stream transform or materialization through view rids", async () => {
	const job = await call(bob, "POST", "/stream-worker/api/transforms", {
		id: `sv-job-${suffix}`,
		source: viewA,
		sink: viewB,
	});
	expect(job.status).toBe(404);
	const into = await call(bob, "POST", "/stream-worker/api/materializations", {
		id: `sv-mat-${suffix}`,
		source: viewB,
		datasetRid: datasetA,
		mode: "append",
	});
	expect(into.status).toBe(404);
	const own = await call(alice, "POST", "/stream-worker/api/materializations", {
		id: `sv-own-${suffix}`,
		source: viewA,
		datasetRid: datasetA,
		mode: "append",
	});
	expect(own.status).toBe(200);
	const listed = await call(bob, "GET", "/stream-worker/api/materializations");
	expect(listed.body).not.toContain(`sv-own-${suffix}`);
	const removed = await call(bob, "DELETE", `/stream-worker/api/materializations/sv-own-${suffix}`);
	expect(removed.status).toBe(404);
	await call(alice, "DELETE", `/stream-worker/api/materializations/sv-own-${suffix}`);
});

test("another org cannot open the live records socket of a stream", async () => {
	const server = Bun.serve({
		port: 0,
		fetch: (req, srv) =>
			userContext.run(bob, () => upgradeStreamProxy(req, srv, new URL(req.url))),
		websocket: {
			open: (ws) => (ws.data as { open: (w: unknown) => void }).open(ws),
			message: () => {},
			close: (ws) => (ws.data as { close: (w: unknown) => void }).close(ws),
		},
	});
	try {
		const response = await fetch(
			`http://localhost:${server.port}/stream-proxy/ws/${viewA}/liveRecords`,
		);
		expect(response.status).toBe(404);
	} finally {
		server.stop(true);
	}
});

test("another org cannot read or publish stream records through the dataset path", async () => {
	const read = await call(bob, "GET", `/stream-proxy/api/streams/${datasetA}/branches/master/records`);
	expect(read.body).not.toContain(`alice-${suffix}`);
	const partition = await call(bob, "GET", `/stream-proxy/api/streams/${datasetA}/views/${viewA}/partition/0/records`);
	expect(partition.body).not.toContain(`alice-${suffix}`);
	const publish = await call(bob, "POST", `/stream-proxy/api/streams/${datasetA}/views/${viewA}/jsonRecords`, [{ injected: true }]);
	expect(publish.status).toBeGreaterThanOrEqual(400);
	const bulk = await call(bob, "POST", "/stream-catalog/api/catalog/streams/bulk/views/latest", [{ datasetRid: datasetA }]);
	expect(bulk.body).not.toContain(viewA);
	const removed = await call(bob, "DELETE", `/stream-catalog/api/catalog/streams/${datasetA}`);
	expect(removed.status).toBeGreaterThanOrEqual(400);
	expect(streamByView(viewA)).toBeTruthy();
});

test("another org cannot read worker diagnostics of runs on its datasets", async () => {
	const name = datasetA.split(".").pop();
	const run = `ri.foundry.main.job.${name}-seed`;
	const own = await call(alice, "GET", `/stream-worker/api/${run}/summary`);
	expect(own.status).toBe(200);
	const summary = await call(bob, "GET", `/stream-worker/api/${run}/summary`);
	expect(summary.status).toBeGreaterThanOrEqual(400);
	const dump = await call(bob, "GET", `/stream-worker/api/${run}/pod-0/heapdump`);
	expect(dump.status).toBeGreaterThanOrEqual(400);
	const ui = await call(bob, "GET", `/stream-worker/flink-ui/${run}`);
	expect(ui.status).toBeGreaterThanOrEqual(400);
	const listed = await call(bob, "GET", "/stream-worker/api");
	expect(listed.body).not.toContain(datasetA);
});
