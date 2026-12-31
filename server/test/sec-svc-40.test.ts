import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createUser, insertToken, sha256 } from "../lib/accounts";
import { commitToBranch } from "../lib/code-repo";
import { handleGit } from "../lib/git-transport";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const project = `ri.compass.main.folder.s40-${suffix}`;
const repo = `ri.stemma.main.repository.s40-${suffix}`;
const dataset = `ri.foundry.main.dataset.s40-${suffix}`;
const table = `ri.tables.main.table.s40-${suffix}`;

const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin,
});

let alice: CurrentUser;
let viewer: CurrentUser;
let mallory: CurrentUser;
let admin: CurrentUser;
let first = "";
let second = "";

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 200 }));
};

const add = (rid: string, type: Resource["type"], parent: string | null, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy, createdAt: now, updatedAt: now });
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	alice = as(await createUser({ username: `s40-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `s40-mallory-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `s40-viewer-${suffix}`, isAdmin: false }));
	admin = as(await createUser({ username: `s40-admin-${suffix}`, isAdmin: true }), true);
	add(project, "compass-project", "ri.compass.main.folder.0", alice.id);
	add(repo, "code-repository", project, alice.id);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	first = (await commitToBranch(repo, "master", "seed", new Map([["secret.py", "TOKEN = 'one'\n"]]))).hash;
	second = (await commitToBranch(repo, "master", "rotate", new Map([["secret.py", "TOKEN = 'two'\n"], ["more.py", "x = 1\n"]]))).hash;
	add(dataset, "dataset", project, alice.id);
	const now = new Date().toISOString();
	const txn = `ri.foundry-catalog.main.transaction.s40-${suffix}`;
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.s40-${suffix}`, datasetRid: dataset, parentBranchId: null, createdAt: now });
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,salary\n1,100\n2,900\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: true }, { name: "salary", type: "INTEGER", nullable: true }] });
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

describe("support tickets", () => {
	test("other users cannot list, read or delete a ticket", async () => {
		const created = await call(alice, "POST", "/support-manager/api/tickets", { subject: "vpn", description: "my password is hunter2" });
		expect(created.status).toBe(200);
		const ticket = await created.json();
		const listed = await (await call(mallory, "GET", "/support-manager/api/tickets")).json();
		expect(listed.values.map((t: { rid: string }) => t.rid)).not.toContain(ticket.rid);
		expect((await call(mallory, "GET", `/support-manager/api/tickets/${ticket.rid}`)).status).toBe(404);
		expect((await call(mallory, "DELETE", `/support-manager/api/tickets/${ticket.rid}`)).status).toBe(404);
		expect((await call(alice, "GET", `/support-manager/api/tickets/${ticket.rid}`)).status).toBe(200);
		const own = await (await call(alice, "GET", "/support-manager/api/tickets")).json();
		expect(own.values.map((t: { rid: string }) => t.rid)).toContain(ticket.rid);
		const all = await (await call(admin, "GET", "/support-manager/api/tickets")).json();
		expect(all.values.map((t: { rid: string }) => t.rid)).toContain(ticket.rid);
		expect((await call(alice, "DELETE", `/support-manager/api/tickets/${ticket.rid}`)).status).toBe(204);
	});
});

describe("repository ranges", () => {
	test("rid:ref ranges are checked against the repository", async () => {
		const range = `${repo}:${first}..${repo}:${second}`;
		const paths = [
			`/stemma/api/repos/v2/diff/${range}`,
			`/stemma/api/repos/commits/${range}`,
			`/stemma-work-state/api/diff/${range}`,
			`/stemma-work-state/api/work-states/commits/${range}`,
		];
		for (const path of paths) {
			const denied = await call(mallory, "GET", path);
			expect([403, 404]).toContain(denied.status);
			const allowed = await call(alice, "GET", path);
			expect(allowed.status).toBe(200);
		}
		const diff = await (await call(alice, "GET", `/stemma/api/repos/v2/diff/${range}`)).json();
		expect(diff.addedFiles).toContain("more.py");
	});

	test("check results and commit authors are not readable across repositories", async () => {
		const checks = await call(mallory, "POST", "/stemma/api/repos/checks/batch", { [repo]: ["master"] });
		expect([403, 404]).toContain(checks.status);
		const info = await (await call(mallory, "POST", "/stemma/api/repos/commits/commit-hash-user-info", { commitHash: second })).json();
		expect(info).toBeNull();
	});
});

describe("work states", () => {
	test("a user without access to the repository cannot read or change its work state", async () => {
		const opened = await call(alice, "POST", "/stemma-work-state/api/work-states", { repositoryRid: repo, branchName: "master" });
		expect(opened.status).toBe(200);
		const rid = (await opened.json()).rid as string;
		const base = `/stemma-work-state/api/work-states/${rid}`;
		expect((await call(alice, "GET", `${base}/status`)).status).toBe(200);
		const read = await call(mallory, "GET", `${base}/paths/contents/secret.py`);
		expect([403, 404]).toContain(read.status);
		const readBatch = await call(mallory, "POST", `${base}/paths/contents`, ["secret.py"]);
		expect([403, 404]).toContain(readBatch.status);
		const write = await call(mallory, "POST", `${base}/paths/bulkFiles`, { files: [{ path: "evil.py", base64Contents: btoa("pwn") }] });
		expect([403, 404]).toContain(write.status);
		const push = await call(mallory, "POST", `${base}/push`, {});
		expect([403, 404]).toContain(push.status);
		const removed = await call(mallory, "DELETE", base);
		expect([403, 404]).toContain(removed.status);
		const files = await (await call(alice, "GET", `${base}/status`)).json();
		expect(files.fileChanges.addedFiles).not.toContain("evil.py");
		expect((await call(alice, "GET", `${base}/paths/contents/secret.py`)).status).toBe(200);
	});
});

describe("pull requests", () => {
	test("pull requests and their comments stay with the repository's readers", async () => {
		await commitToBranch(repo, "feature", "work", new Map([["secret.py", "TOKEN = 'three'\n"]]));
		const created = await call(alice, "POST", "/stemma-pull-request/api/pulls", { baseRepositoryRid: repo, baseBranchName: "master", headCommitish: "feature", title: "rotate token", description: "internal only" });
		expect(created.status).toBe(200);
		const pr = await created.json();
		const base = `/stemma-pull-request/api/pulls/${pr.rid}`;
		const comment = await (await call(alice, "POST", `${base}/comments/global`, { content: { text: "private note" } })).json();
		const denied = (response: Response) => expect([403, 404]).toContain(response.status);
		denied(await call(mallory, "GET", base));
		denied(await call(mallory, "GET", `${base}/record`));
		denied(await call(mallory, "GET", `${base}/record/all`));
		denied(await call(mallory, "GET", `${base}/merge/info`));
		denied(await call(mallory, "GET", `${base}/approval`));
		denied(await call(mallory, "GET", `${base}/comments/global`));
		denied(await call(mallory, "POST", `${base}/comments/global`, { content: { text: "spam" } }));
		denied(await call(mallory, "DELETE", `/stemma-pull-request/api/pulls/comments/global/${comment.rid}`));
		denied(await call(mallory, "PUT", `/stemma-pull-request/api/pulls/comments/global/${comment.rid}`, { content: { text: "forged" } }));
		denied(await call(mallory, "PUT", `${base}/review`, { reviewStatus: "APPROVED" }));
		denied(await call(mallory, "PUT", `${base}/update`, { status: "CLOSED", title: "pwned" }));
		denied(await call(mallory, "POST", `${base}/merge`, {}));
		for (const [method, path, data] of [
			["POST", "/stemma-pull-request/api/pulls/batch", { pullRequestRids: [pr.rid] }],
			["POST", "/stemma-pull-request/api/pulls/v2", {}],
			["GET", "/stemma-pull-request/api/pulls", undefined],
		] as const) {
			const response = await call(mallory, method, path, data);
			expect(JSON.stringify(await response.json())).not.toContain(pr.rid);
			const own = await call(alice, method, path, data);
			expect(JSON.stringify(await own.json())).toContain(pr.rid);
		}
		const [batchReview] = await (await call(mallory, "PUT", "/stemma-pull-request/api/pulls/review/batch", [{ pullRequestRid: pr.rid, reviewStatus: "REJECTED" }])).json().catch(() => []);
		expect(batchReview).toBeUndefined();
		const batchUpdate = await (await call(mallory, "PUT", "/stemma-pull-request/api/pulls/update/batch", [{ pullRequestRid: pr.rid, title: "pwned" }])).json().catch(() => []);
		expect(JSON.stringify(batchUpdate)).not.toContain("pwned");
		const after = await (await call(alice, "GET", base)).json();
		expect(after.title).toBe("rotate token");
		expect(after.status).toBe("OPEN");
		const comments = await (await call(alice, "GET", `${base}/comments/global`)).json();
		expect(comments.map((c: { rid: string }) => c.rid)).toEqual([comment.rid]);
		expect(comments[0].content).toEqual({ text: "private note" });
		const approval = await (await call(alice, "GET", `${base}/approval`)).json();
		expect(approval.status).toBe("PENDING");
	});
});

describe("notification subscriptions", () => {
	test("a user cannot subscribe, unsubscribe or list channels for someone else", async () => {
		const channel = `ri.foundry.main.dataset.s40-sub-${suffix}`;
		expect((await call(alice, "POST", "/notifications/api/subscribed", { channels: [channel], users: [], groups: [] })).status).toBe(204);
		const forged = await call(mallory, "POST", "/notifications/api/subscribed", { channels: [`${channel}-spam`], users: [alice.id], groups: [] });
		expect(forged.status).toBe(403);
		const removed = await call(mallory, "POST", "/notifications/api/unsubscribed", { channels: [channel], users: [alice.id], groups: [] });
		expect(removed.status).toBe(403);
		const wiped = await call(mallory, "POST", "/notifications/api/unsubscribed", { all: true, channels: [], users: [alice.id], groups: [] });
		expect(wiped.status).toBe(403);
		const group = await call(mallory, "POST", "/notifications/api/subscribed", { channels: [channel], users: [], groups: ["everyone"] });
		expect(group.status).toBe(403);
		const peeked = await call(mallory, "POST", "/notifications/api/subscriptions/list", { users: [alice.id] });
		expect(peeked.status).toBe(403);
		const all = await (await call(mallory, "POST", "/notifications/api/subscriptions/list/all", {})).json();
		expect(all).not.toContain(channel);
		expect(await (await call(alice, "GET", `/notifications/api/subscribed/channel/${channel}`)).json()).toBe(true);
		expect(await (await call(admin, "POST", "/notifications/api/subscriptions/list", { users: [alice.id] })).json()).toContain(channel);
	});
});

describe("tables", () => {
	test("table rids are checked against their dataset", async () => {
		const denied = (response: Response) => expect([403, 404]).toContain(response.status);
		denied(await call(mallory, "POST", `/tables/api/tables/${table}/statistics/summary`, {}));
		denied(await call(mallory, "GET", `/tables/api/tables/${table}/schema`));
		denied(await call(mallory, "GET", `/tables/api/tables/${table}/versions`));
		denied(await call(mallory, "PUT", `/tables/api/tables/${table}/schema`, { fieldSchemaList: [{ name: "pwned", type: "STRING" }] }));
		for (const [path, data] of [
			["/tables/api/tables/batch", [table]],
			["/tables/api/tables/batch/schema", [table]],
			["/tables/api/tables/batch/version", { requests: { [table]: {} } }],
		] as const) {
			expect(JSON.stringify(await (await call(mallory, "POST", path, data)).json())).not.toContain(table);
			expect(JSON.stringify(await (await call(alice, "POST", path, data)).json())).toContain(table);
		}
		const listed = await (await call(mallory, "GET", "/tables/api/tables?limit=1000")).json();
		expect(listed.tables.map((t: { rid: string }) => t.rid)).not.toContain(table);
		const stats = await (await call(alice, "POST", `/tables/api/tables/${table}/statistics/summary`, {})).json();
		expect(stats.columns.salary.max).toBe(900);
		const schema = await (await call(alice, "GET", `/tables/api/tables/${table}/schema`)).json();
		expect(schema.fieldSchemaList.map((f: { name: string }) => f.name)).toEqual(["id", "salary"]);
	});
});

describe("taurus workflows", () => {
	test("a reader cannot execute a workflow that writes a dataset", async () => {
		const created = await call(alice, "POST", "/taurus/api/workflow", {
			displayName: "rules",
			parentFolderRid: project,
			inputs: [{ datasetRid: dataset }],
			outputs: [{ outputId: "out-1", datasetRid: dataset }],
			rules: [{ id: "r1", name: "high", input: dataset, conditions: [{ column: "salary", operator: "gt", value: 500 }] }],
		});
		expect(created.status).toBe(200);
		const rid = (await created.json()).workflowRid as string;
		const before = transactions.filter((t) => t.datasetRid === dataset).length;
		const executed = await call(viewer, "POST", `/taurus/api/workflow/${rid}/execute`, { branch: "master" });
		expect([403, 404]).toContain(executed.status);
		expect(transactions.filter((t) => t.datasetRid === dataset).length).toBe(before);
		const own = await call(alice, "POST", `/taurus/api/workflow/${rid}/execute`, { branch: "master" });
		expect(own.status).toBe(200);
		expect((await own.json()).status).toBe("SUCCEEDED");
		const foreign = await call(mallory, "GET", `/taurus/api/workflow/${rid}`);
		expect([403, 404]).toContain(foreign.status);
	});
});

describe("sync service", () => {
	test("sync state, jobs and outputs follow access to the dataset", async () => {
		const base = `/foundry-sync/api/sync2/dataset/${dataset}/branch/master/target/s40-target`;
		const outputRid = `ri.foundry.main.dataset.s40-out-${suffix}`;
		const created = await call(alice, "PUT", `${base}/sync`, { mode: "SNAPSHOT", outputRid, syncProperties: { syncSpec: { syncType: "REST" } } });
		expect(created.status).toBe(200);
		const run = await call(alice, "POST", `/foundry-sync/api/runner/dataset/${dataset}/branch/master/target/s40-target/run`, {});
		expect(run.status).toBe(200);
		const job = (await run.json()) as { jobRid: string };
		const denied = (response: Response) => expect([403, 404]).toContain(response.status);
		denied(await call(viewer, "POST", `${base}/sync/pause`, {}));
		denied(await call(mallory, "POST", `${base}/sync/pause`, {}));
		denied(await call(mallory, "GET", `/foundry-sync/api/runner/jobs/${job.jobRid}`));
		denied(await call(mallory, "DELETE", `/foundry-sync/api/jobs/${job.jobRid}`));
		denied(await call(mallory, "GET", `/foundry-sync/api/sync2/output/${outputRid}/info`));
		const listing = JSON.stringify(await (await call(mallory, "GET", "/foundry-sync/api/targets/info")).json());
		expect(listing).not.toContain("s40-target");
		const stillThere = await (await call(alice, "GET", `${base.replace("/sync2/dataset", "/sync2/dataset")}`.replace(/\/branch.*/, "/syncs"))).json();
		expect(stillThere.find((s: { syncKey: { targetName: string } }) => s.syncKey.targetName === "s40-target").syncState.paused).toBe(false);
		expect((await call(alice, "GET", `/foundry-sync/api/runner/jobs/${job.jobRid}`)).status).toBe(200);
		expect((await call(alice, "POST", `${base}/sync/pause`, {})).status).toBe(200);
		const readerView = JSON.stringify(await (await call(viewer, "GET", `/foundry-sync/api/sync2/dataset/${dataset}/syncs`)).json());
		expect(readerView).not.toContain("sessionId");
		expect(readerView).not.toContain("tokenId");
	});
});

describe("table jobs", () => {
	test("reported job queries and links stay with the dataset's readers", async () => {
		const jobRid = `ri.foundry.main.job.s40-${suffix}`;
		const stored = await call(alice, "PUT", `/tables/api/jobs/${jobRid}`, { tableRid: table, externalLink: { type: "url", url: "https://internal.example/report" }, query: "select salary from secret" });
		expect(stored.status).toBe(200);
		const deniedWrite = await call(mallory, "PUT", `/tables/api/jobs/${jobRid}`, { tableRid: table, query: "select 1" });
		expect([403, 404]).toContain(deniedWrite.status);
		const read = await call(mallory, "GET", `/tables/api/jobs/${jobRid}`);
		expect([200, 404]).toContain(read.status);
		if (read.status === 200) {
			const data = await read.json();
			expect(data.queries).toEqual({});
			expect(data.externalLinks).toEqual({});
		}
		const batch = await (await call(mallory, "POST", "/tables/api/jobs/batch", [jobRid])).json();
		expect(batch.jobs[jobRid]).toBeUndefined();
		expect(batch.externalLinks[table]).toBeUndefined();
		const own = await (await call(alice, "GET", `/tables/api/jobs/${jobRid}`)).json();
		expect(own.queries[table]).toBe("select salary from secret");
	});
});

describe("stemma write authorization", () => {
	test("a reader cannot create refs, change settings or set the default branch", async () => {
		const denied = (response: Response) => expect([403, 404]).toContain(response.status);
		denied(await call(viewer, "POST", `/stemma/api/repos/${repo}/refs`, { refName: "refs/heads/pwn", commitHash: first }));
		denied(await call(viewer, "POST", `/stemma/api/repos/${repo}/settings/requireCommitMessage`, true));
		denied(await call(viewer, "PUT", `/stemma/api/repos/${repo}/head`, { defaultBranch: "refs/heads/master" }));
		denied(await call(viewer, "PUT", `/stemma-work-state/api/repos/${repo}/${encodeURIComponent("master")}/fallbacks`, { names: ["master"] }));
		const branches = await (await call(alice, "GET", `/stemma/api/repos/${repo}/branches`)).json();
		expect(branches).not.toContain("refs/heads/pwn");
	});
});

describe("stemma read authorization", () => {
	test("an outsider cannot read files, blame, branches or search a repository", async () => {
		const base = `/stemma/api/repos/${repo}`;
		const paths = [
			`${base}/paths/contents/secret.py?commitish=master`,
			`${base}/contents/search?query=TOKEN&ref=master`,
			`${base}/blame/secret.py?commitish=master`,
			`${base}/branches`,
			`${base}/paths/bulk-contents/?commitish=master&recursive=true`,
		];
		for (const path of paths) {
			expect([403, 404]).toContain((await call(mallory, "GET", path)).status);
			expect((await call(alice, "GET", path)).status).toBe(200);
		}
		const listed = await (await call(mallory, "GET", "/stemma/api/repos")).json();
		expect(listed.map((r: { rid: string }) => r.rid)).not.toContain(repo);
		const heads = await (await call(mallory, "POST", "/stemma/api/repos/batch/headCommit", [repo])).json();
		expect(heads[repo]).toBeUndefined();
	});
});


describe("stemma git transport", () => {
	const patFor = async (user: CurrentUser) => {
		const value = `s40.git.${crypto.randomUUID()}`;
		await insertToken({
			id: crypto.randomUUID(),
			userId: user.id,
			name: "sec-svc-40 git",
			description: "",
			hash: sha256(value),
			clientId: "sec-svc-40",
			state: "ENABLED",
			expiresAt: Date.now() + 3_600_000,
		});
		return value;
	};
	const advertise = async (pat: string, service: string) =>
		handleGit(
			new Request(`http://localhost/stemma/git/${repo}.git/info/refs?service=${service}`, {
				headers: { authorization: `Bearer ${pat}` },
			}),
			"/stemma/git",
		);

	test("smart http clone and push follow repository access", async () => {
		const outsider = await patFor(mallory);
		const reader = await patFor(viewer);
		const owner = await patFor(alice);
		expect((await advertise(outsider, "git-upload-pack")).status).toBe(403);
		expect((await advertise(outsider, "git-receive-pack")).status).toBe(403);
		expect((await advertise(reader, "git-receive-pack")).status).toBe(403);
		const allowed = await advertise(reader, "git-upload-pack");
		expect(allowed.status).toBe(200);
		expect((await advertise(owner, "git-receive-pack")).status).toBe(200);
		const pushed = await handleGit(
			new Request(`http://localhost/stemma/git/${repo}.git/git-receive-pack`, {
				method: "POST",
				headers: { authorization: `Bearer ${outsider}`, "content-type": "application/x-git-receive-pack-request" },
				body: new Uint8Array([48, 48, 48, 48]),
			}),
			"/stemma/git",
		);
		expect([403, 404]).toContain(pushed.status);
	});
});

describe("stemma repository creation", () => {
	test("a reader cannot create a repository inside a project by path or parent", async () => {
		const projectName = project.split(".").pop() as string;
		const byPath = await call(viewer, "POST", "/stemma/api/repos", { path: `/${projectName}/s40-planted-${suffix}` });
		expect([403, 404]).toContain(byPath.status);
		const byParent = await call(mallory, "POST", "/stemma/api/repos", { name: `s40-planted2-${suffix}`, parentRid: project });
		expect([403, 404]).toContain(byParent.status);
		expect(resources.some((r) => r.name.startsWith("s40-planted"))).toBe(false);
		const own = await call(alice, "POST", "/stemma/api/repos", { path: `/${projectName}/s40-owned-${suffix}` });
		expect(own.status).toBe(200);
	});
});

describe("taurus output datasets", () => {
	test("executing a workflow needs write access to its outputs at run time", async () => {
		const other = `ri.compass.main.folder.s40-other-${suffix}`;
		const target = `ri.foundry.main.dataset.s40-target-${suffix}`;
		add(other, "compass-project", "ri.compass.main.folder.0", alice.id);
		add(target, "dataset", other, alice.id);
		const now = new Date().toISOString();
		branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.s40t-${suffix}`, datasetRid: target, parentBranchId: null, createdAt: now });
		state.roleGrants[other] = [
			{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
			{ role: "compass:manage", principal: { type: "USER", id: mallory.id } },
		];
		const workspace = `ri.compass.main.folder.s40-ws-${suffix}`;
		add(workspace, "compass-project", "ri.compass.main.folder.0", mallory.id);
		state.roleGrants[workspace] = [{ role: "compass:manage", principal: { type: "USER", id: mallory.id } }];
		const created = await call(mallory, "POST", "/taurus/api/workflow", {
			displayName: "overwrite",
			parentFolderRid: workspace,
			inputs: [],
			outputs: [{ outputId: "out-1", datasetRid: target }],
			rules: [],
		});
		expect(created.status).toBe(200);
		const rid = (await created.json()).workflowRid as string;
		state.roleGrants[other] = [{ role: "compass:manage", principal: { type: "USER", id: alice.id } }];
		const before = transactions.filter((t) => t.datasetRid === target).length;
		const executed = await call(mallory, "POST", `/taurus/api/workflow/${rid}/execute`, { branch: "master" });
		expect([403, 404]).toContain(executed.status);
		expect(transactions.filter((t) => t.datasetRid === target).length).toBe(before);
		state.roleGrants[other] = [
			{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
			{ role: "compass:manage", principal: { type: "USER", id: mallory.id } },
		];
		const granted = await call(mallory, "POST", `/taurus/api/workflow/${rid}/execute`, { branch: "master" });
		expect(granted.status).toBe(200);
		expect(transactions.filter((t) => t.datasetRid === target).length).toBe(before + 1);
	});
});
