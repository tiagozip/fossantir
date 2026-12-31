import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let alice: CurrentUser;
let mallory: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};

beforeAll(async () => {
	await loadServices();
	alice = as(await createUser({ username: `s10-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `s10-mallory-${suffix}`, isAdmin: false }));
});

describe("data-health check groups", () => {
	const createGroup = async () => {
		const response = await call(alice, "POST", "/data-health/api/checkgroups", { checkGroupName: `alice-${suffix}` });
		expect(response.status).toBe(200);
		return ((await response.json()) as { rid: string }).rid;
	};

	test("another user cannot rename or delete a check group", async () => {
		const rid = await createGroup();
		const rename = await call(mallory, "POST", `/data-health/api/checkgroups/${rid}`, { checkGroupName: "pwned" });
		expect(rename.status).toBe(403);
		const removed = await call(mallory, "DELETE", `/data-health/api/checkgroups/${rid}`);
		expect(removed.status).toBe(403);
		const read = await call(alice, "GET", `/data-health/api/checkgroups/${rid}`);
		expect(read.status).toBe(200);
		expect(((await read.json()) as { checkGroupName: string }).checkGroupName).toBe(`alice-${suffix}`);
	});

	test("another user cannot grant themselves manage on a check group", async () => {
		const rid = await createGroup();
		const grant = await call(mallory, "POST", `/data-health/api/checkgroups/${rid}/permission/set`, {
			usersToSetPermission: [{ checkGroupPermission: "MANAGE", allowedUsers: [mallory.id], allowedGroups: [] }],
			usersToRevokePermission: { users: [alice.id] },
		});
		expect(grant.status).toBe(403);
		const permission = await call(mallory, "POST", "/data-health/api/checkgroups/permission", [rid]);
		expect(((await permission.json()) as { checkGroupRidsToPermission: Record<string, string> }).checkGroupRidsToPermission[rid]).toBe("NONE");
	});

	test("the owner and a granted editor keep working", async () => {
		const rid = await createGroup();
		const grant = await call(alice, "POST", `/data-health/api/checkgroups/${rid}/permission/set`, {
			usersToSetPermission: [{ checkGroupPermission: "EDIT", allowedUsers: [mallory.id], allowedGroups: [] }],
		});
		expect(grant.status).toBe(200);
		const rename = await call(mallory, "POST", `/data-health/api/checkgroups/${rid}`, { checkGroupName: "edited" });
		expect(rename.status).toBe(200);
		const escalate = await call(mallory, "POST", `/data-health/api/checkgroups/${rid}/permission/set`, {
			usersToSetPermission: [{ checkGroupPermission: "MANAGE", allowedUsers: [mallory.id], allowedGroups: [] }],
		});
		expect(escalate.status).toBe(403);
		expect((await call(mallory, "DELETE", `/data-health/api/checkgroups/${rid}`)).status).toBe(403);
		expect((await call(alice, "DELETE", `/data-health/api/checkgroups/${rid}`)).status).toBe(200);
	});
});

describe("custom stylesheets", () => {
	test("another user cannot overwrite or delete a stylesheet", async () => {
		const namespace = `ri.slate.main.namespace.s10-${suffix}`;
		const created = await call(alice, "POST", "/slate/api/customStylesheet", {
			parentNamespaceRid: namespace,
			name: "Theme",
			content: "body { color: red }",
		});
		expect(created.status).toBe(200);
		const { rid } = (await created.json()) as { rid: string };
		const overwrite = await call(mallory, "POST", `/slate/api/customStylesheet/${rid}`, {
			name: "Theme",
			content: "body { background: url(https://evil.example/x) }",
		});
		expect(overwrite.status).toBe(403);
		const removed = await call(mallory, "DELETE", `/slate/api/customStylesheet/${rid}`);
		expect(removed.status).toBe(403);
		const loaded = await call(alice, "GET", `/slate/api/customStylesheet/load/${rid}`);
		expect(((await loaded.json()) as { content: string }).content).toBe("body { color: red }");
		const update = await call(alice, "POST", `/slate/api/customStylesheet/${rid}`, { name: "Theme", content: "body {}" });
		expect(update.status).toBe(200);
		expect((await call(alice, "DELETE", `/slate/api/customStylesheet/${rid}`)).status).toBe(204);
	});
});

describe("row and column policies on raw readers", () => {
	const datasetRid = `ri.foundry.main.dataset.s10-${suffix}`;
	const txnRid = `ri.foundry-catalog.main.transaction.s10-${suffix}`;

	beforeAll(() => {
		const now = new Date().toISOString();
		resources.push({ rid: datasetRid, name: `s10-${suffix}`, type: "dataset", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: now, updatedAt: now });
		branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.s10-${suffix}`, datasetRid, parentBranchId: null, createdAt: now });
		transactions.push({ rid: txnRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
		const content = "id,secret\n1,4242\n2,9001\n";
		files.push({ path: "part-0.csv", datasetRid, transactionRid: txnRid, sizeBytes: content.length, content });
		schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: true }, { name: "secret", type: "INTEGER", nullable: true }] });
		attachPolicy(datasetRid, "gps:view", { condition: { type: "true" }, columnPolicies: { secret: { type: "false" } } });
	});

	afterAll(() => clearPolicies(datasetRid));

	test("table stats do not reveal a masked column", async () => {
		const response = await call(alice, "POST", "/monocle/api/table/stats", [{ datasetRid, branch: "master" }]);
		expect(response.status).toBe(403);
		const text = JSON.stringify(await response.json());
		expect(text).not.toContain("9001");
		expect(text).not.toContain("4242");
	});

	test("dataset preview does not reveal a masked column", async () => {
		const response = await call(alice, "GET", `/contour/api/dataset-preview/v2/${datasetRid}/branches/master/async`);
		expect(response.status).toBe(200);
		const text = JSON.stringify(await response.json());
		expect(text).not.toContain("9001");
		expect(text).not.toContain("4242");
	});

	test("async dataset preview jobs do not reveal a masked column", async () => {
		const started = await call(alice, "GET", `/contour/api/dataset-preview/${datasetRid}/branches/master/async`);
		const job = (await started.json()) as { inProgress?: { jobId: string } };
		const response = await call(alice, "GET", `/contour/api/dataset-preview/poll/${job.inProgress?.jobId}`);
		const text = JSON.stringify(await response.json());
		expect(text).not.toContain("9001");
		expect(text).not.toContain("4242");
	});

	test("an admin still sees the real values", async () => {
		const admin = { ...alice, isAdmin: true };
		const response = await call(admin, "GET", `/contour/api/dataset-preview/v2/${datasetRid}/branches/master/async`);
		expect(JSON.stringify(await response.json())).toContain("9001");
	});
});

describe("dataset metadata writes", () => {
	const project = `ri.compass.main.folder.s10m-${suffix}`;
	const datasetRid = `ri.foundry.main.dataset.s10m-${suffix}`;
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

	beforeAll(() => {
		process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
		const now = new Date().toISOString();
		resources.push({ rid: project, name: `s10m-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: now, updatedAt: now });
		resources.push({ rid: datasetRid, name: `s10m-${suffix}`, type: "dataset", parent: project, createdBy: alice.id, createdAt: now, updatedAt: now });
		state.roleGrants[project] = [
			{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
			{ role: "compass:view", principal: { type: "USER", id: mallory.id } },
		];
	});

	afterAll(() => {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	});

	test("a viewer reads but cannot overwrite dataset metadata", async () => {
		const base = `/foundry-metadata/api/metadata/v2/datasets/${datasetRid}`;
		expect((await call(alice, "POST", base, { owner: { team: "alice" } })).status).toBe(200);
		expect((await call(mallory, "GET", base)).status).toBe(200);
		expect((await call(mallory, "POST", `${base}?replace=true`, { owner: { team: "mallory" } })).status).toBe(403);
		expect((await call(mallory, "POST", `${base}/namespaces`, ["owner"])).status).toBe(403);
		expect((await call(mallory, "POST", `/foundry-metadata/api/metadata/datasets/${datasetRid}/namespaces/paged`, { namespaces: ["owner"] })).status).toBe(403);
		const read = await call(alice, "GET", base);
		expect(await read.json()).toEqual({ owner: { team: "alice" } });
	});
});

describe("data-health checks on datasets the caller cannot write", () => {
	const project = `ri.compass.main.folder.s10c-${suffix}`;
	const datasetRid = `ri.foundry.main.dataset.s10c-${suffix}`;
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	let checkRid = "";

	beforeAll(async () => {
		process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
		const now = new Date().toISOString();
		resources.push({ rid: project, name: `s10c-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: now, updatedAt: now });
		resources.push({ rid: datasetRid, name: `s10c-${suffix}`, type: "dataset", parent: project, createdBy: alice.id, createdAt: now, updatedAt: now });
		state.roleGrants[project] = [
			{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
			{ role: "compass:view", principal: { type: "USER", id: mallory.id } },
		];
		const created = await call(alice, "POST", "/data-health/api/checks/v2", {
			checkName: "freshness",
			participants: [{ datasetRid, branchId: "master", columnNames: [] }],
			notes: "original",
		});
		checkRid = (await created.json()) as string;
	});

	afterAll(() => {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	});

	test("a viewer cannot edit, snooze, pause or delete the check", async () => {
		expect(typeof checkRid).toBe("string");
		expect((await call(mallory, "POST", `/data-health/api/checks/v2/${checkRid}`, { notes: "pwned" })).status).toBe(403);
		expect((await call(mallory, "POST", "/data-health/api/checks/state/snooze", { checksToSnooze: [checkRid], snoozeReason: "x" })).status).toBe(403);
		expect((await call(mallory, "POST", `/data-health/api/checks/state/pause/${checkRid}`)).status).toBe(403);
		expect((await call(mallory, "DELETE", "/data-health/api/checks/v2/bulk", [checkRid])).status).toBe(403);
		expect((await call(mallory, "DELETE", `/data-health/api/checks/v2/${checkRid}`)).status).toBe(403);
		const stored = await call(alice, "POST", "/data-health/api/checks/v2/bulk/get", [checkRid]);
		const body = (await stored.json()) as Record<string, { notes?: string }>;
		expect(body[checkRid]?.notes).toBe("original");
	});

	test("the owner can still edit and delete the check", async () => {
		expect((await call(alice, "POST", `/data-health/api/checks/v2/${checkRid}`, { notes: "mine" })).status).toBe(200);
		expect((await call(alice, "DELETE", `/data-health/api/checks/v2/${checkRid}`)).status).toBe(200);
	});
});

describe("data-health monitoring views for a read-only viewer", () => {
	const project = `ri.compass.main.folder.s10v-${suffix}`;
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	let viewRid = "";
	let ruleRid = "";

	beforeAll(async () => {
		process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
		const now = new Date().toISOString();
		resources.push({ rid: project, name: `s10v-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: now, updatedAt: now });
		state.roleGrants[project] = [
			{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
			{ role: "compass:view", principal: { type: "USER", id: mallory.id } },
		];
		const created = await call(alice, "POST", "/data-health/api/monitoring/v2/views", { name: `view-${suffix}`, parentFolderRid: project });
		viewRid = ((await created.json()) as { monitoringViewRid: string }).monitoringViewRid;
		const rules = await call(alice, "PUT", `/data-health/api/monitoring/v2/monitoring-view/${viewRid}/rules`, {
			requests: [{ monitorName: "rule", templateRid: "ri.data-health.main.monitor-template.dataset-row-count", targetType: "DATASET" }],
		});
		ruleRid = ((await rules.json()) as { monitorRules: Array<{ rid?: string; monitorRuleRid?: string }> }).monitorRules[0].rid ?? "";
	});

	afterAll(() => {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	});

	test("the view is a project resource the viewer can read", async () => {
		expect(viewRid).toStartWith("ri.data-health.main.monitoring-view.");
		expect(ruleRid).toBeTruthy();
		expect((await call(mallory, "GET", `/data-health/api/monitoring/views/${viewRid}`)).status).toBe(200);
	});

	test("a viewer cannot rename, reconfigure or empty the view", async () => {
		const base = "/data-health/api";
		expect((await call(mallory, "POST", `${base}/monitoring/v2/views/${viewRid}`, { name: "pwned" })).status).toBe(403);
		expect((await call(mallory, "POST", `${base}/monitoring/checks/${viewRid}/add`, [])).status).toBe(403);
		expect((await call(mallory, "POST", `${base}/monitoring/v2/monitoring-view/${viewRid}/severities/CRITICAL/actions/add`, { type: "x" })).status).toBe(403);
		expect((await call(mallory, "POST", `${base}/monitoring/v2/monitoring-view/${viewRid}/rules/${ruleRid}`, { monitorName: "pwned" })).status).toBe(403);
		expect((await call(mallory, "DELETE", `${base}/monitoring/v2/monitoring/rules`, { monitorRuleRids: [ruleRid] })).status).toBe(403);
		const read = await call(alice, "GET", `${base}/monitoring/views/${viewRid}`);
		expect(JSON.stringify(await read.json())).not.toContain("pwned");
		const rules = await call(alice, "POST", `${base}/monitoring/v2/monitoring-view/${viewRid}/rules`, {});
		expect(((await rules.json()) as { monitorRules: unknown[] }).monitorRules.length).toBe(1);
	});

	test("the owner can still update the view and its rules", async () => {
		const base = "/data-health/api";
		expect((await call(alice, "POST", `${base}/monitoring/v2/views/${viewRid}`, { name: "renamed" })).status).toBe(200);
		expect((await call(alice, "POST", `${base}/monitoring/v2/monitoring-view/${viewRid}/rules/${ruleRid}`, { monitorName: "renamed" })).status).toBe(200);
	});
});

describe("data-health subscriptions", () => {
	const project = `ri.compass.main.folder.s10s-${suffix}`;
	const datasetRid = `ri.foundry.main.dataset.s10s-${suffix}`;
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	let checkRid = "";

	beforeAll(async () => {
		process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
		const now = new Date().toISOString();
		resources.push({ rid: project, name: `s10s-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: now, updatedAt: now });
		resources.push({ rid: datasetRid, name: `s10s-${suffix}`, type: "dataset", parent: project, createdBy: alice.id, createdAt: now, updatedAt: now });
		state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: alice.id } }];
		const created = await call(alice, "POST", "/data-health/api/checks/v2", {
			checkName: "freshness",
			participants: [{ datasetRid, branchId: "master", columnNames: [] }],
		});
		checkRid = (await created.json()) as string;
	});

	afterAll(() => {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	});

	const subscribers = async () => {
		const response = await call(alice, "POST", "/data-health/api/notifications/subscribed/users/v2", { checkRids: [checkRid] });
		return JSON.stringify(await response.json());
	};

	test("a user without access cannot subscribe to a check on a dataset they cannot read", async () => {
		const response = await call(mallory, "POST", `/data-health/api/notifications/subscribe/users/${checkRid}`, { users: [mallory.id], groups: [] });
		expect(response.status).toBe(403);
		expect(await subscribers()).not.toContain(mallory.id);
		expect((await call(mallory, "POST", `/data-health/api/notifications/subscribe/${checkRid}`)).status).toBe(403);
		expect((await call(mallory, "POST", "/data-health/api/notifications/subscribe/users/bulk", [{ checkRid, usersAndGroupsToSubscribe: { users: [mallory.id], groups: [] } }])).status).toBe(403);
		expect(await subscribers()).not.toContain(mallory.id);
	});

	test("a user cannot subscribe someone else to a check group they do not edit", async () => {
		const created = await call(alice, "POST", "/data-health/api/checkgroups", { checkGroupName: `subs-${suffix}` });
		const group = ((await created.json()) as { rid: string }).rid;
		expect((await call(mallory, "POST", `/data-health/api/notifications/subscribe/checkgroup/users/${group}`, { users: [alice.id], groups: [] })).status).toBe(403);
		expect((await call(mallory, "POST", `/data-health/api/notifications/unsubscribe/checkgroup/users/${group}`, { users: [alice.id], groups: [] })).status).toBe(403);
		expect((await call(alice, "POST", `/data-health/api/notifications/subscribe/checkgroup/users/${group}`, { users: [mallory.id], groups: [] })).status).toBe(200);
	});

	test("an owner can subscribe and unsubscribe themselves and others", async () => {
		const response = await call(alice, "POST", `/data-health/api/notifications/subscribe/users/${checkRid}`, { users: [alice.id, mallory.id], groups: [] });
		expect(response.status).toBe(200);
		expect(await subscribers()).toContain(mallory.id);
		expect((await call(alice, "POST", `/data-health/api/notifications/unsubscribe/users/${checkRid}`, { users: [mallory.id], groups: [] })).status).toBe(200);
		expect(await subscribers()).not.toContain(mallory.id);
	});
});
