import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createSession, createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, resources, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const projectA = `ri.compass.main.folder.s22-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.s22-a-${suffix}`;
const bucketA = `s22-secrets-${suffix}`;
const txnA = `ri.foundry-catalog.main.transaction.s22-a-${suffix}`;
const repoA = `ri.stemma.main.repository.s22-a-${suffix}`;

let owner: CurrentUser;
let outsider: CurrentUser;
let peer: CurrentUser;
let viewer: CurrentUser;
const cookies = new Map<string, string>();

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
	init: RequestInit = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const extra = {
		cookie: `FOSSANTIR_SESSION=${cookies.get(user.id) ?? ""}`,
		...((init.headers as Record<string, string>) ?? {}),
	};
	const req = new Request(url, {
		method,
		headers:
			data === undefined
				? extra
				: { "content-type": "application/json", ...extra },
		body:
			data === undefined
				? (init.body as BodyInit | undefined)
				: JSON.stringify(data),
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
	const a = await createUser({ username: `s22-owner-${suffix}`, isAdmin: false });
	const b = await createUser({
		username: `s22-outsider-${suffix}`,
		isAdmin: false,
	});
	const c = await createUser({ username: `s22-peer-${suffix}`, isAdmin: false });
	owner = as(a);
	outsider = as(b);
	peer = as(c);
	const v = await createUser({ username: `s22-viewer-${suffix}`, isAdmin: false });
	viewer = as(v);
	cookies.set(c.id, (await createSession(c.id, "127.0.0.1", "test")).id);
	cookies.set(a.id, (await createSession(a.id, "127.0.0.1", "test")).id);
	cookies.set(b.id, (await createSession(b.id, "127.0.0.1", "test")).id);
	const orgA = createOrganization(`s22-org-a-${suffix}`);
	const orgB = createOrganization(`s22-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id, c.id, v.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	const stamp = new Date().toISOString();
	resources.push({
		rid: projectA,
		name: `s22-project-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: a.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	resources.push({
		rid: datasetA,
		name: bucketA,
		type: "dataset",
		parent: projectA,
		createdBy: a.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	resources.push({
		rid: repoA,
		name: `s22-repo-${suffix}`,
		type: "code-repository",
		parent: projectA,
		createdBy: a.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.s22-${suffix}`,
		datasetRid: datasetA,
		parentBranchId: null,
		createdAt: stamp,
	});
	transactions.push({
		rid: txnA,
		datasetRid: datasetA,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	const content = "id,secret\n1,classified\n";
	files.push({
		path: "part-0.csv",
		datasetRid: datasetA,
		transactionRid: txnA,
		sizeBytes: content.length,
		content,
	});
	state.roleGrants[projectA] = [
		{ role: "compass:manage", principal: { type: "USER", id: a.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	for (let i = files.length - 1; i >= 0; i--)
		if (files[i].datasetRid === datasetA) files.splice(i, 1);
	for (let i = transactions.length - 1; i >= 0; i--)
		if (transactions[i].datasetRid === datasetA) transactions.splice(i, 1);
	for (let i = branches.length - 1; i >= 0; i--)
		if (branches[i].datasetRid === datasetA) branches.splice(i, 1);
	for (const rid of [projectA, datasetA, repoA]) {
		const index = resources.findIndex((r) => r.rid === rid);
		if (index >= 0) resources.splice(index, 1);
	}
	delete state.roleGrants[projectA];
});

test("the s3 api refuses another organization's dataset addressed by name", async () => {
	const own = await call(owner, "GET", `/io/s3/api/${bucketA}?list-type=2`);
	expect(own.status).toBe(200);
	expect(await own.text()).toContain("part-0.csv");

	const listed = await call(outsider, "GET", `/io/s3/api/${bucketA}?list-type=2`);
	expect(listed.status).toBeGreaterThanOrEqual(400);

	const read = await call(outsider, "GET", `/io/s3/api/${bucketA}/part-0.csv`);
	expect(read.status).toBeGreaterThanOrEqual(400);
	expect(await read.text()).not.toContain("classified");

	const written = await call(
		outsider,
		"PUT",
		`/io/s3/api/${bucketA}/implanted.csv`,
		undefined,
		{ body: "id\n9\n", headers: { "content-type": "text/csv" } },
	);
	expect(written.status).toBeGreaterThanOrEqual(400);
	expect(files.some((file) => file.path === "implanted.csv")).toBe(false);

	const deleted = await call(
		outsider,
		"DELETE",
		`/io/s3/api/${bucketA}/part-0.csv`,
	);
	expect(deleted.status).toBeGreaterThanOrEqual(400);
	expect(files.some((file) => file.path === "part-0.csv")).toBe(true);

	const buckets = await call(outsider, "GET", "/io/s3/api");
	expect(await buckets.text()).not.toContain(datasetA);
});

test("the s3 api refuses a same-organization user without a role grant", async () => {
	const listed = await call(peer, "GET", `/io/s3/api/${bucketA}?list-type=2`);
	expect(listed.status).toBe(403);
	const read = await call(peer, "GET", `/io/s3/api/${bucketA}/part-0.csv`);
	expect(read.status).toBe(403);
	const written = await call(
		peer,
		"PUT",
		`/io/s3/api/${bucketA}/peer.csv`,
		undefined,
		{ body: "id\n9\n", headers: { "content-type": "text/csv" } },
	);
	expect(written.status).toBe(403);
	expect(files.some((file) => file.path === "peer.csv")).toBe(false);
	const buckets = await call(peer, "GET", "/io/s3/api");
	expect(await buckets.text()).not.toContain(datasetA);
});

test("jemma builds, logs and aborts follow access to the repository", async () => {
	const { commitToBranch } = await import("../lib/code-repo");
	await commitToBranch(
		repoA,
		"master",
		"init",
		new Map([
			["app.py", "def broken(:\n  pass\n"],
			["notes.json", '{"secret": '],
		]),
	);
	const made = await call(owner, "POST", "/jemma/api/builds?wait=true", {
		repositoryRid: repoA,
		ref: "master",
		jobs: [{ name: "ci", type: "Checks" }],
	});
	expect(made.status).toBe(200);
	const summary = (await made.json()) as {
		build: { rid: string };
		allJobs: { rid: string }[];
	};
	const buildRid = summary.build.rid;
	const jobRid = summary.allJobs[0].rid;

	const ownLogs = await call(owner, "GET", `/jemma/api/builds/${jobRid}/0/logs`);
	expect(ownLogs.status).toBe(200);

	for (const user of [outsider, peer]) {
		const logs = await call(user, "GET", `/jemma/api/builds/${jobRid}/0/logs`);
		expect(logs.status).toBeGreaterThanOrEqual(403);
		const scan = await call(
			user,
			"GET",
			`/jemma/api/builds/${jobRid}/code-scan-report`,
		);
		expect(scan.status).toBeGreaterThanOrEqual(403);
		const tests = await call(user, "GET", `/jemma/api/tests/${jobRid}`);
		expect(tests.status).toBeGreaterThanOrEqual(403);
		const full = await call(
			user,
			"GET",
			`/jemma/api/builds/${buildRid}/full-summary`,
		);
		expect(full.status).toBeGreaterThanOrEqual(403);
		const graph = await call(user, "GET", "/jemma/api/builds/graph");
		expect(JSON.stringify(await graph.json())).not.toContain(buildRid);
		const status = await call(
			user,
			"POST",
			"/jemma/api/builds/batch/status-report",
			{ buildRids: [buildRid] },
		);
		expect(JSON.stringify(await status.json())).not.toContain(buildRid);
		const lookup = await call(
			user,
			"POST",
			"/jemma/api/builds/batch/builds-for-jobs",
			{ jobRids: [jobRid] },
		);
		expect(JSON.stringify(await lookup.json())).not.toContain(buildRid);
		const abort = await call(user, "POST", `/jemma/api/builds/${buildRid}/abort`);
		expect(abort.status).toBeGreaterThanOrEqual(403);
	}
});

test("a repository test command cannot read files on the host", async () => {
	const { commitToBranch } = await import("../lib/code-repo");
	const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
	const { tmpdir } = await import("node:os");
	const { join } = await import("node:path");
	const dir = await mkdtemp(join(tmpdir(), "s22-host-"));
	const marker = join(dir, "host-secret.txt");
	const secret = `host-secret-${suffix}`;
	await writeFile(marker, secret);
	await commitToBranch(
		repoA,
		"probe",
		"probe",
		new Map([[".fossantir-ci.yml", `test: "cat ${marker}; echo done"\n`]]),
	);
	const made = await call(owner, "POST", "/jemma/api/builds?wait=true", {
		repositoryRid: repoA,
		ref: "probe",
		jobs: [{ name: "unit", type: "Test" }],
	});
	const jobRid = ((await made.json()) as { allJobs: { rid: string }[] })
		.allJobs[0].rid;
	const logs = await (
		await call(owner, "GET", `/jemma/api/builds/${jobRid}/0/logs`)
	).text();
	await rm(dir, { recursive: true, force: true });
	expect(logs).toContain("done");
	expect(logs).not.toContain(secret);
});

test("only the uploader or an admin can change, migrate or delete a jdbc driver", async () => {
	const { pg } = await import("../db");
	const base = "/magritte-coordinator/api/driver-store";
	const uploaded = await call(
		owner,
		"POST",
		`${base}/driver/upload/s22-${suffix}.jar`,
		undefined,
		{
			body: new Uint8Array([1, 2, 3]),
			headers: { "content-type": "application/octet-stream" },
		},
	);
	expect(uploaded.status).toBe(200);
	const driverId = ((await uploaded.json()) as { driverId: string }).driverId;
	const outsiderFolder = `ri.compass.main.folder.s22-b-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid: outsiderFolder,
		name: `s22-b-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: outsider.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	const migrated = await call(
		outsider,
		"PUT",
		`${base}/driver/${driverId}/migrate`,
		{ parentRid: outsiderFolder },
	);
	expect(migrated.status).toBe(403);
	const assigned = await call(
		outsider,
		"PUT",
		`${base}/driver/${driverId}/agent/s22-agent-${suffix}`,
	);
	expect(assigned.status).toBe(403);
	const removed = await call(outsider, "DELETE", `${base}/driver/${driverId}`);
	expect(removed.status).toBe(403);
	const [row] = await pg`select migration_status from jdbc_drivers where id = ${driverId}`;
	expect(row.migration_status).toBe("NOT_MIGRATED");
	expect(
		(await pg`select 1 from jdbc_driver_agents where driver_id = ${driverId}`)
			.length,
	).toBe(0);
	const own = await call(owner, "DELETE", `${base}/driver/${driverId}`);
	expect(own.status).toBe(204);
	const index = resources.findIndex((r) => r.rid === outsiderFolder);
	if (index >= 0) resources.splice(index, 1);
});

test("interventions refuse platform changes and foreign resource updates from ordinary users", async () => {
	const { kvGet, kvSet } = await import("../db");
	const { reloadInterventionState } = await import("../services/interventions");
	const original = structuredClone(await reloadInterventionState());
	const rid = `ri.interventions.main.intervention.s22-${suffix}`;
	const seeded = structuredClone(original);
	seeded.interventions.push({
		...structuredClone(original.interventions[0]),
		rid,
		key: `s22:${suffix}`,
		resources: [
			{
				...structuredClone(original.interventions[0].resources[0]),
				id: datasetA,
				compassRid: datasetA,
				projectRid: projectA,
				status: "PENDING",
				ignored: null,
				assigneeIds: [owner.id],
			},
		],
	});
	await kvSet("interventions", "state", seeded);
	try {
		const base = "/interventions/api/interventions";
		const removed = await call(viewer, "DELETE", `${base}/${rid}`);
		expect(removed.status).toBe(403);
		const status = await call(viewer, "POST", `${base}/${rid}/setStatus`, "FINISHED");
		expect(status.status).toBe(403);
		const due = await call(viewer, "POST", `${base}/${rid}/setDueDate`, "2020-01-01T00:00:00.000Z");
		expect(due.status).toBe(403);
		const viewers = await call(viewer, "POST", `${base}/${rid}/viewers`, [viewer.id]);
		expect(viewers.status).toBe(403);
		const upsert = await call(viewer, "PUT", `${base}/${rid}/resources`, {
			id: datasetA,
			compassRid: datasetA,
			status: "COMPLETE",
		});
		expect(upsert.status).toBe(403);
		const completed = await call(viewer, "PUT", `${base}/${rid}/resources/status`, {
			resourceIdsToSetComplete: [datasetA],
		});
		expect(completed.status).toBe(403);
		const ignored = await call(viewer, "PUT", `${base}/${rid}/resources/ignored`, {
			resourceIdsToIgnore: [datasetA],
		});
		expect(ignored.status).toBe(403);
		const reassigned = await call(viewer, "PUT", `${base}/${rid}/resources/bulkReassign`, {
			resourceIds: [datasetA],
			assignees: [viewer.id],
		});
		expect(reassigned.status).toBe(403);
		const everything = await call(viewer, "PUT", `${base}/${rid}/resources/bulkReassign`, {
			assignees: [viewer.id],
		});
		expect(everything.status).toBe(403);
		const stored = (await kvGet<typeof original>("interventions", "state"))?.interventions.find(
			(item) => item.rid === rid,
		);
		expect(stored?.status).toBe(original.interventions[0].status);
		expect(stored?.resources[0].status).toBe("PENDING");
		expect(stored?.resources[0].ignored).toBeNull();
		expect(stored?.resources[0].assigneeIds).toEqual([owner.id]);
		const own = await call(owner, "PUT", `${base}/${rid}/resources/status`, {
			resourceIdsToSetComplete: [datasetA],
		});
		expect(own.status).toBe(200);
	} finally {
		await kvSet("interventions", "state", original);
		await reloadInterventionState();
	}
});

test("an upgrade pull request needs write access to the repository", async () => {
	const { pg } = await import("../db");
	const response = await call(viewer, "POST", `/interventions/api/upgrade/repos/${repoA}`, {
		templateTokens: { interventionKey: "transforms-python:python-39-upgrade" },
	});
	expect(response.status).toBe(403);
	const rows = await pg`select 1 from stemma_pull_requests where base_repository_rid = ${repoA}`;
	expect(rows.length).toBe(0);
});
