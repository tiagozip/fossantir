import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const projectA = `ri.compass.main.folder.s22i-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.s22i-a-${suffix}`;

let owner: CurrentUser;
let outsider: CurrentUser;
let admin: CurrentUser;

const as = (
	user: { id: string; username: string },
	isAdmin = false,
): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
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

const createIssue = async (title: string, description: string) => {
	const response = await call(owner, "POST", "/issues/api/issues", {
		title,
		description,
		linkedResourceRid: datasetA,
	});
	expect(response.status).toBe(200);
	return ((await response.json()) as { rid: string }).rid;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `s22i-owner-${suffix}` });
	const b = await createUser({ username: `s22i-outsider-${suffix}` });
	const c = await createUser({ username: `s22i-admin-${suffix}`, isAdmin: true });
	owner = as(a);
	outsider = as(b);
	admin = as(c, true);
	const stamp = new Date().toISOString();
	resources.push({
		rid: projectA,
		name: `s22i-project-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: a.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	resources.push({
		rid: datasetA,
		name: `s22i-dataset-${suffix}`,
		type: "dataset",
		parent: projectA,
		createdBy: a.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	state.roleGrants[projectA] = [
		{ role: "compass:manage", principal: { type: "USER", id: a.id } },
	];
	await loadServices();
});

afterAll(async () => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	for (const rid of [projectA, datasetA]) {
		const index = resources.findIndex((item) => item.rid === rid);
		if (index >= 0) resources.splice(index, 1);
	}
	delete state.roleGrants[projectA];
	await kvSet("issue-templates", "state", {});
	await kvSet("issue-rules", "state", {});
	await kvSet("issue-config", "support", []);
});

test("an unrelated user cannot read another user's issue", async () => {
	const secret = `classified-${suffix}`;
	const rid = await createIssue("payroll leak", secret);

	const read = await call(outsider, "GET", `/issues/api/issues/${rid}`);
	expect(read.status).toBe(404);
	expect(await read.text()).not.toContain(secret);

	const summary = await call(
		outsider,
		"GET",
		`/issues/api/issues/${rid}/full-summary`,
	);
	expect(summary.status).toBe(404);
	expect(await summary.text()).not.toContain(secret);

	const records = await call(
		outsider,
		"GET",
		`/issues/api/issues/${rid}/records`,
	);
	expect(records.status).toBe(404);

	const searched = await call(
		outsider,
		"POST",
		"/issues/api/search/issues/v2/search",
		{},
	);
	const searchBody = await searched.text();
	expect(searchBody).not.toContain(secret);
	expect(searchBody).not.toContain(rid);

	const batched = await call(outsider, "POST", "/issues/api/search/issues/v2/batch", {
		requests: [{}],
	});
	expect(await batched.text()).not.toContain(secret);

	const comments = await call(
		outsider,
		"GET",
		`/issues/api/comments/${rid}/comments`,
	);
	expect(comments.status).toBe(404);

	const paged = await call(outsider, "POST", "/issues/api/comments/comments/page", {
		issueRid: rid,
	});
	expect(paged.status).toBe(404);

	const own = await call(owner, "GET", `/issues/api/issues/${rid}`);
	expect(own.status).toBe(200);
	expect(await own.text()).toContain(secret);
});

test("an unrelated user cannot change, comment on or delete another user's issue", async () => {
	const rid = await createIssue("deployment outage", `details-${suffix}`);

	const written = await call(outsider, "PUT", `/issues/api/issues/${rid}`, {
		title: "pwned",
		status: "CLOSED",
	});
	expect(written.status).toBe(404);

	const commented = await call(
		outsider,
		"PUT",
		`/issues/api/comments/issues/${rid}/comment`,
		{ content: { text: "injected" } },
	);
	expect(commented.status).toBe(404);

	const tagged = await call(outsider, "POST", "/issues/api/batch/resource/tags", {
		issueRids: [rid],
		addTagRids: [`ri.issues.main.tag.${suffix}`],
	});
	expect(tagged.status).toBeLessThan(500);

	const deleted = await call(outsider, "DELETE", `/issues/api/issues/${rid}`);
	expect(deleted.status).toBe(404);

	const batchDeleted = await call(outsider, "DELETE", "/issues/api/batch/issues", {
		issueRids: [rid],
	});
	expect(batchDeleted.status).toBeLessThan(500);

	const batchWritten = await call(outsider, "PUT", "/issues/api/batch/issues", {
		issueRids: [rid],
		update: { status: "CLOSED" },
	});
	expect(JSON.stringify(await batchWritten.json())).not.toContain(rid);

	const after = await call(owner, "GET", `/issues/api/issues/${rid}`);
	expect(after.status).toBe(200);
	const issue = (await after.json()) as {
		title: string;
		status: string;
		tagRids: string[];
	};
	expect(issue.title).toBe("deployment outage");
	expect(issue.status).toBe("OPEN");
	expect(issue.tagRids).toEqual([]);
});

test("global issue settings are writable only by admins", async () => {
	const template = await call(outsider, "PUT", "/issues/api/templates", {
		name: `t-${suffix}`,
	});
	expect(template.status).toBe(403);

	const rule = await call(outsider, "PUT", "/issues/api/rules/v2", {
		name: `r-${suffix}`,
		action: { status: "CLOSED" },
	});
	expect(rule.status).toBe(403);

	const config = await call(outsider, "PUT", "/issues/api/config/support", {
		supportTeamRid: `ri.issues.main.support-team.${suffix}`,
	});
	expect(config.status).toBe(403);

	const tag = await call(outsider, "POST", "/issues/api/tags", {
		name: `tag-${suffix}`,
	});
	expect(tag.status).toBe(403);

	expect((await call(outsider, "GET", "/issues/api/templates")).status).toBe(200);
	expect((await call(outsider, "GET", "/issues/api/rules/v2")).status).toBe(200);

	const adminTemplate = await call(admin, "PUT", "/issues/api/templates", {
		name: `t-admin-${suffix}`,
	});
	expect(adminTemplate.status).toBe(200);
	const templateRid = ((await adminTemplate.json()) as { rid: string }).rid;
	const stolen = await call(outsider, "POST", `/issues/api/templates/${templateRid}`, {
		name: "pwned",
	});
	expect(stolen.status).toBe(403);
	const removed = await call(
		outsider,
		"DELETE",
		`/issues/api/templates/${templateRid}`,
	);
	expect(removed.status).toBe(403);
	const stillThere = await call(
		admin,
		"GET",
		`/issues/api/templates/${templateRid}`,
	);
	expect(((await stillThere.json()) as { name: string }).name).toBe(
		`t-admin-${suffix}`,
	);

	const adminRule = await call(admin, "PUT", "/issues/api/rules/v2", {
		name: `r-admin-${suffix}`,
		condition: { status: "OPEN" },
		action: { status: "CLOSED" },
	});
	expect(adminRule.status).toBe(200);
	const ruleRid = ((await adminRule.json()) as { rid: string }).rid;
	const ruleEdit = await call(outsider, "POST", `/issues/api/rules/v2/${ruleRid}`, {
		enabled: false,
	});
	expect(ruleEdit.status).toBe(403);
	const ruleDelete = await call(
		outsider,
		"DELETE",
		`/issues/api/rules/v2/${ruleRid}`,
	);
	expect(ruleDelete.status).toBe(403);
});

test("issue rules cannot close issues the caller cannot write", async () => {
	const rid = await createIssue("rule target", `rule-${suffix}`);
	const adminRule = await call(admin, "PUT", "/issues/api/rules/v2", {
		name: `apply-${suffix}`,
		condition: { status: "OPEN" },
		action: { status: "CLOSED" },
	});
	expect(adminRule.status).toBe(200);

	const applied = await call(outsider, "POST", "/issues/api/rules/v2/apply", {
		issueRids: [rid],
	});
	expect(applied.status).toBeLessThan(500);
	expect(JSON.stringify(await applied.json())).not.toContain(rid);

	const after = await call(owner, "GET", `/issues/api/issues/${rid}`);
	expect(((await after.json()) as { status: string }).status).toBe("OPEN");
});

test("jigsaw organization homepage configuration is admin only", async () => {
	const orgRid = "ri.multipass..organization.0000";
	const enabled = await call(
		outsider,
		"PUT",
		`/jigsaw/api/org-config/organizations/v2/${orgRid}`,
		{ v2SetupEnabled: true },
	);
	expect(enabled.status).toBe(403);

	const repository = await call(
		outsider,
		"POST",
		`/jigsaw/api/org-config/organizations/v2/${orgRid}/repository`,
		{ repositoryLocation: `ri.compass.main.folder.evil-${suffix}` },
	);
	expect(repository.status).toBe(403);

	const legacy = await call(
		outsider,
		"PUT",
		`/jigsaw/api/org-config/organizations/${orgRid}`,
		{ repositoryId: `ri.compass.main.folder.evil2-${suffix}` },
	);
	expect(legacy.status).toBe(403);

	const read = await call(
		outsider,
		"GET",
		`/jigsaw/api/org-config/organizations/v2/${orgRid}`,
	);
	expect(read.status).toBe(200);
	expect(((await read.json()) as { v2SetupStatus: string }).v2SetupStatus).toBe(
		"NOT_ENABLED",
	);

	const byAdmin = await call(
		admin,
		"PUT",
		`/jigsaw/api/org-config/organizations/v2/${orgRid}`,
		{ v2SetupEnabled: true },
	);
	expect(byAdmin.status).toBe(200);
	const afterAdmin = await call(
		admin,
		"GET",
		`/jigsaw/api/org-config/organizations/v2/${orgRid}`,
	);
	expect(
		((await afterAdmin.json()) as { v2SetupStatus: string }).v2SetupStatus,
	).toBe("ENABLED_THROUGH_CONTROL_PANEL");
	await call(admin, "PUT", `/jigsaw/api/org-config/organizations/v2/${orgRid}`, {
		v2SetupEnabled: false,
	});
});

const gatewayCall = async (
	user: CurrentUser,
	name: string,
	variables: Record<string, unknown>,
) => {
	const response = await call(user, "POST", "/graphql-gateway/api/bulk", {
		requests: [{ name, variables }],
	});
	const text = (await response.text()).trim().replace(/^data:/, "");
	const parsed = JSON.parse(text || "{}") as {
		data?: Record<string, unknown>;
	};
	return { status: response.status, data: parsed.data ?? {} };
};

test("the graphql gateway hides issues from users without access", async () => {
	const secret = `gateway-secret-${suffix}`;
	const rid = await createIssue(secret, "gateway target");

	const own = await gatewayCall(owner, "IssueQuery", { issueRid: rid });
	expect((own.data.issue as { title: string }).title).toBe(secret);

	const foreign = await gatewayCall(outsider, "IssueQuery", { issueRid: rid });
	expect(foreign.data.issue ?? null).toBeNull();

	const badge = await gatewayCall(outsider, "IssueBadgePopoverData", {
		rid: datasetA,
	});
	expect(JSON.stringify(badge)).not.toContain(secret);

	const created = await gatewayCall(outsider, "CreateIssueMutation", {
		title: "planted",
		description: "planted",
		linkedResourceRid: datasetA,
		priority: "HIGH_PRIORITY",
		associatedOrganizations: [],
	});
	expect(created.data.createIssue ?? null).toBeNull();
});

test("the intervention summary export omits resources the caller cannot read", async () => {
	const { kvGet, kvSet: save } = await import("../db");
	const { reloadInterventionState } = await import("../services/interventions");
	const original = structuredClone(await reloadInterventionState());
	const rid = `ri.interventions.main.intervention.s22i-${suffix}`;
	const seeded = structuredClone(original);
	const template = structuredClone(original.interventions[0]);
	seeded.interventions.push({
		...template,
		rid,
		key: `s22i:${suffix}`,
		resources: [
			{
				...structuredClone(template.resources[0]),
				id: datasetA,
				compassRid: datasetA,
				projectRid: projectA,
			},
		],
	});
	await save("interventions", "state", seeded);
	try {
		const path = `/interventions/api/operators/interventions/${rid}/organizations-summary/export`;
		const foreign = await call(outsider, "POST", path, {});
		expect(await foreign.text()).not.toContain(datasetA);
		const own = await call(owner, "POST", path, {});
		expect(await own.text()).toContain(datasetA);
		expect(await kvGet("interventions", "state")).toBeTruthy();
	} finally {
		await save("interventions", "state", original);
		await reloadInterventionState();
	}
});

test("starting a jemma build needs write access to the repository whatever the content type", async () => {
	const repo = `ri.stemma.main.repository.s22i-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid: repo,
		name: `s22i-repo-${suffix}`,
		type: "code-repository",
		parent: projectA,
		createdBy: owner.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	try {
		const { commitToBranch } = await import("../lib/code-repo");
		await commitToBranch(
			repo,
			"master",
			"init",
			new Map([[".fossantir-ci.yml", 'test: "echo planted"\n']]),
		);
		const url = new URL("http://localhost/jemma/api/builds");
		const attempt = async (user: CurrentUser, contentType: string) => {
			const req = new Request(url, {
				method: "POST",
				headers: { "content-type": contentType },
				body: JSON.stringify({
					repositoryRid: repo,
					ref: "master",
					jobs: [{ name: "unit", type: "Test" }],
				}),
			});
			return userContext.run(user, async () => {
				const response = await dispatch(req, url, url.pathname);
				return response ?? new Response("{}");
			});
		};
		for (const type of [
			"application/json",
			"application/octet-stream",
			"multipart/form-data; boundary=x",
		]) {
			const refused = await attempt(outsider, type);
			expect(refused.status).toBeGreaterThanOrEqual(403);
		}
		const { buildsForRef } = await import("../services/jemma");
		expect(buildsForRef(repo, "master")).toEqual([]);
		const allowed = await attempt(owner, "application/octet-stream");
		expect(allowed.status).toBe(200);
		expect(buildsForRef(repo, "master").length).toBe(1);
	} finally {
		const index = resources.findIndex((item) => item.rid === repo);
		if (index >= 0) resources.splice(index, 1);
	}
});

test("issues cannot be filed against or moved onto a resource the caller cannot read", async () => {
	const url = new URL("http://localhost/issues/api/issues");
	const raw = (user: CurrentUser, method: string, target: URL, data: unknown) =>
		userContext.run(user, async () => {
			const req = new Request(target, {
				method,
				headers: { "content-type": "application/octet-stream" },
				body: JSON.stringify(data),
			});
			return (await dispatch(req, target, target.pathname)) ?? new Response("{}");
		});
	const planted = await raw(outsider, "POST", url, {
		title: `planted-${suffix}`,
		linkedResourceRid: datasetA,
	});
	expect(planted.status).toBeGreaterThanOrEqual(403);
	const metadata = await raw(outsider, "POST", url, {
		title: `planted-meta-${suffix}`,
		metadata: {
			type: "data",
			data: { dataLocator: { datasetRid: datasetA, branchId: "master" } },
		},
	});
	expect(metadata.status).toBeGreaterThanOrEqual(403);
	const badge = await gatewayCall(owner, "IssueBadgePopoverData", { rid: datasetA });
	expect(JSON.stringify(badge)).not.toContain("planted-");

	const mine = await call(outsider, "POST", "/issues/api/issues", {
		title: `mine-${suffix}`,
	});
	expect(mine.status).toBe(200);
	const mineRid = ((await mine.json()) as { rid: string }).rid;
	const moved = await raw(
		outsider,
		"PUT",
		new URL(`http://localhost/issues/api/issues/${mineRid}`),
		{ linkedResourceRid: datasetA },
	);
	expect(moved.status).toBeGreaterThanOrEqual(403);
	const reread = await call(outsider, "GET", `/issues/api/issues/${mineRid}`);
	expect(((await reread.json()) as { linkedResourceRid: string | null }).linkedResourceRid).toBeNull();
});

test("code repository security summaries stay with users who can read the repository", async () => {
	const repo = `ri.stemma.main.repository.s22i-sec-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid: repo,
		name: `s22i-sec-repo-${suffix}`,
		type: "code-repository",
		parent: projectA,
		createdBy: owner.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	try {
		const { commitToBranch } = await import("../lib/code-repo");
		await commitToBranch(
			repo,
			"master",
			"init",
			new Map([["pipeline.py", '@Input("/Other/secret-dataset")\n']]),
		);
		for (const tail of [
			"mode",
			"should-prompt-to-enforce",
			"recent-branches/summary",
			"enforceable-mode-by-branch",
			"master/summary",
		]) {
			const refused = await call(
				outsider,
				"GET",
				`/jemma/api/security/${repo}/${tail}`,
			);
			expect(refused.status).toBeGreaterThanOrEqual(403);
		}
		const own = await call(owner, "GET", `/jemma/api/security/${repo}/mode`);
		expect(own.status).toBe(200);
	} finally {
		const index = resources.findIndex((item) => item.rid === repo);
		if (index >= 0) resources.splice(index, 1);
	}
});
