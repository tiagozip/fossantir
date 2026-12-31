import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin });

let alice: CurrentUser;
let bob: CurrentUser;
let admin: CurrentUser;
let orgA: string;
let orgB: string;

const call = (user: CurrentUser, method: string, path: string, data?: unknown, headers: Record<string, string> = {}) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json", ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};
const denied = (response: Response) => expect([403, 404]).toContain(response.status);

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `s23-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `s23-bob-${suffix}`, isAdmin: false });
	const c = await createUser({ username: `s23-admin-${suffix}`, isAdmin: true });
	alice = as(a);
	bob = as(b);
	admin = as(c, true);
	orgA = createOrganization(`s23-a-${suffix}`).rid;
	orgB = createOrganization(`s23-b-${suffix}`).rid;
	setOrganizationMembers(orgA, [a.id]);
	setOrganizationMembers(orgB, [b.id]);
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("kairos matrices belong to their creator", async () => {
	const created = await call(alice, "PUT", "/ai-fde/api/create-matrix", { operation: { title: "alice-private" }, security: {} });
	expect(created.status).toBe(200);
	const { id } = (await created.json()) as { id: string };
	expect((await call(alice, "PUT", "/ai-fde/api/load-matrix", { matrixGid: id })).status).toBe(200);
	denied(await call(bob, "PUT", "/ai-fde/api/load-matrix", { matrixGid: id }));
	denied(await call(bob, "PUT", "/ai-fde/api/materialize", { matrixGid: id }));
	denied(await call(bob, "PUT", "/ai-fde/api/materialize-with-hash", { matrixGid: id }));
	denied(await call(bob, "POST", "/ai-fde/api/copy-matrix", { matrixGid: id, title: "stolen" }));
	denied(await call(bob, "PUT", "/ai-fde/api/apply-matrix-operations", { id, operations: [{ type: "setTitle", setTitle: { title: "pwned" } }] }));
	const after = (await (await call(alice, "PUT", "/ai-fde/api/load-matrix", { matrixGid: id })).json()) as { matrix: { title: string }; revisionId: number };
	expect(after.matrix.title).toBe("alice-private");
	expect(after.revisionId).toBe(1);
	expect((await call(admin, "PUT", "/ai-fde/api/load-matrix", { matrixGid: id })).status).toBe(200);
});

test("library builder libraries, workstates, policies and proposals belong to their creator", async () => {
	const created = await call(alice, "POST", "/ai-fde/api/library-builder/v1/create", { name: "alice-library" });
	expect(created.status).toBe(200);
	const body = (await created.json()) as { libraryDetails: { rid: string }; initialSandbox: { id: string; version: string } };
	const rid = body.libraryDetails.rid;
	const sandbox = body.initialSandbox;
	const base = `/ai-fde/api/library-builder/v1/${rid}`;
	denied(await call(bob, "GET", base));
	denied(await call(bob, "GET", `${base}/settings`));
	denied(await call(bob, "GET", `${base}/sandboxes/get/all`));
	denied(await call(bob, "GET", `${base}/versions/history`));
	expect(((await (await call(bob, "POST", "/ai-fde/api/library-builder/v1/get/by-rids", { rids: [rid] })).json()) as { libraries: unknown[] }).libraries).toHaveLength(0);
	denied(await call(bob, "PUT", "/ai-fde/api/library-builder/v1/sandboxes/get-with-snapshot", { libraryRid: rid, sandboxId: sandbox.id }));
	denied(await call(bob, "POST", `${base}/sandboxes/${sandbox.id}/push`, { currentVersionId: sandbox.version, librarySnapshot: { expressions: ["evil"], transforms: [], arguments: {} } }));
	denied(await call(bob, "POST", `${base}/sandboxes/create`, { name: "evil" }));
	denied(await call(bob, "POST", `${base}/settings`, { newSettings: { evil: true } }));
	const ours = (await (await call(alice, "GET", `${base}/sandboxes/get/all`)).json()) as { sandboxes: unknown[] };
	expect(ours.sandboxes).toHaveLength(1);
	expect(((await (await call(alice, "GET", `${base}/settings`)).json()) as { evil?: boolean }).evil).toBeUndefined();

	const state = `/ai-fde/api/library-workstate/${rid}/${sandbox.id}`;
	expect((await call(alice, "POST", state, { workState: { note: "alice-secret" } })).status).toBe(200);
	denied(await call(bob, "GET", state));
	denied(await call(bob, "POST", state, { workState: { note: "bob" } }));
	denied(await call(bob, "DELETE", state));
	expect(JSON.stringify(await (await call(alice, "GET", state)).json())).toContain("alice-secret");

	const policy = `/ai-fde/api/${rid}/library-approval-policy/v1`;
	expect((await call(alice, "POST", policy, { policy: { type: "required", reviewers: ["alice"] } })).status).toBe(200);
	denied(await call(bob, "GET", policy));
	denied(await call(bob, "POST", policy, { policy: { type: "none" } }));
	expect(JSON.stringify(await (await call(alice, "GET", policy)).json())).toContain("alice");

	const feature = (await (await call(alice, "POST", `${base}/sandboxes/create`, { name: "feature" })).json()) as { sandbox: { id: string } };
	const proposed = await call(alice, "POST", `/ai-fde/api/library-builder/${rid}/proposals/create`, { details: { name: "ship", sourceSandbox: feature.sandbox.id, targetSandbox: sandbox.id } });
	expect(proposed.status).toBe(200);
	const proposal = ((await proposed.json()) as { proposal: { id: string; rid: string } }).proposal;
	denied(await call(bob, "GET", `/ai-fde/api/library-builder/${proposal.rid}`));
	expect(((await (await call(bob, "PUT", "/ai-fde/api/library-builder/proposals/getMany", { proposalRids: [proposal.rid] })).json()) as { proposals: unknown[] }).proposals).toHaveLength(0);
	denied(await call(bob, "POST", `/ai-fde/api/library-builder/${rid}/proposals/by-created-at`, {}));
	denied(await call(bob, "POST", `/ai-fde/api/library-builder/${rid}/proposals/${proposal.id}/close`, { reason: "bob" }));
	denied(await call(bob, "POST", `/ai-fde/api/library-builder/${rid}/proposals/create`, { details: { name: "evil", sourceSandbox: feature.sandbox.id, targetSandbox: sandbox.id } }));
	const still = (await (await call(alice, "GET", `/ai-fde/api/library-builder/${proposal.rid}`)).json()) as { proposal: { status: { type: string } } };
	expect(still.proposal.status.type).toBe("open");
	expect((await call(admin, "GET", base)).status).toBe(200);
});

test("licenses are readable only inside the caller's organization and writable only by admins", async () => {
	const created = await call(admin, "POST", `/foundry-container-service/api/licenses?organizationRid=${orgA}`, { name: `s23-license-${suffix}` });
	expect(created.status).toBe(200);
	const { license } = (await created.json()) as { license: { rid: string } };
	const rid = license.rid;
	denied(await call(bob, "GET", `/foundry-container-service/api/licenses?organizationRid=${orgA}`));
	const unscoped = await call(bob, "GET", "/foundry-container-service/api/licenses");
	expect(unscoped.status).toBe(200);
	expect(JSON.stringify(await unscoped.json())).not.toContain(rid);
	denied(await call(bob, "GET", `/foundry-container-service/api/licenses/${rid}?organizationRid=${orgA}`));
	denied(await call(bob, "GET", `/foundry-container-service/api/licenses/${rid}/usage`));
	denied(await call(bob, "POST", `/foundry-container-service/api/licenses?organizationRid=${orgB}`, { name: "bob-license" }));
	denied(await call(alice, "POST", `/foundry-container-service/api/licenses?organizationRid=${orgA}`, { name: "alice-license" }));
	denied(await call(alice, "PUT", `/foundry-container-service/api/licenses/${rid}?organizationRid=${orgA}`, { name: "renamed" }));
	denied(await call(bob, "PUT", `/foundry-container-service/api/licenses/${rid}/access?organizationRid=${orgB}`, { accessLevel: { type: "allowedForOrg", allowedForOrg: {} } }));
	denied(await call(alice, "POST", `/foundry-container-service/api/licenses/${rid}/usage?organizationRid=${orgA}`, { rstudio: { users: ["x"] } }));
	denied(await call(bob, "DELETE", `/foundry-container-service/api/licenses/${rid}`));
	const own = await call(alice, "GET", `/foundry-container-service/api/licenses?organizationRid=${orgA}`);
	expect(own.status).toBe(200);
	expect(((await own.json()) as { licenses: { rid: string }[] }).licenses.map((item) => item.rid)).toContain(rid);
	const read = await call(admin, "GET", `/foundry-container-service/api/licenses/${rid}`);
	expect(read.status).toBe(200);
	expect(((await read.json()) as { name: string }).name).toBe(`s23-license-${suffix}`);
	expect((await call(admin, "DELETE", `/foundry-container-service/api/licenses/${rid}`)).status).toBe(204);
});

test("kubernetes namespace grants are admin only", async () => {
	const namespace = { namespaceName: `s23-${suffix}` };
	const patch = { namespace, addGrantPatches: { grants: { NAMESPACE_RUBIX_VIEWER: [{ type: "user", user: bob.id }] } } };
	denied(await call(bob, "PUT", "/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants", patch));
	denied(await call(bob, "POST", "/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants", { namespaces: [namespace] }));
	const read = await call(admin, "POST", "/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants", { namespaces: [namespace] });
	expect(read.status).toBe(200);
	expect(JSON.stringify(await read.json())).not.toContain(bob.id);
	expect((await call(admin, "PUT", "/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants", patch)).status).toBe(200);
	const after = await call(admin, "POST", "/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants", { namespaces: [namespace] });
	expect(JSON.stringify(await after.json())).toContain(bob.id);
});

test("model management settings cannot be rewritten by ordinary users", async () => {
	const enrollment = `ri.control-panel.main.enrollment.s23-${suffix}`;
	const base = `/language-model-service/api/model-management/enrollment/${enrollment}`;
	denied(await call(bob, "PUT", `${base}/config`, { enrollmentConfig: { enabled: false, tier: "FREE" } }));
	denied(await call(bob, "PUT", `${base}/self-service-config`, { enabled: false }));
	denied(await call(bob, "PUT", `${base}/usage-attribution-config`, { attributions: [{ evil: true }] }));
	denied(await call(bob, "PUT", `/language-model-service/api/model-management/model-family-enablement/${enrollment}/GPT`, { enabled: false }));
	denied(await call(bob, "PUT", `/language-model-service/api/model-management/feature-enablement/${enrollment}`, { feature: "EVIL", enabled: true }));
	const config = (await (await call(admin, "GET", `${base}/config`)).json()) as { enrollmentConfig: { enabled: boolean; tier: string } };
	expect(config.enrollmentConfig.enabled).toBe(true);
	expect(config.enrollmentConfig.tier).toBe("STANDARD");
	expect((await call(admin, "PUT", `${base}/config`, { enrollmentConfig: { tier: "PREMIUM" } })).status).toBe(200);
	const changed = (await (await call(admin, "GET", `${base}/config`)).json()) as { enrollmentConfig: { tier: string } };
	expect(changed.enrollmentConfig.tier).toBe("PREMIUM");
});

const dataset = (owner: CurrentUser, name: string) => {
	const rid = `ri.foundry.main.dataset.s23-${name}-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid, name: `s23-${name}-${suffix}`, type: "dataset", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	transactions.push({ rid: `ri.foundry-catalog.main.transaction.s23-${name}-${suffix}`, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	return rid;
};

test("a job spec cannot be overwritten through its rid by someone without write access to its datasets", async () => {
	const mine = dataset(alice, "specA");
	const theirs = dataset(bob, "specB");
	const specRid = `ri.foundry.main.job-spec.s23-${suffix}`;
	const spec = (output: string, tag: string) => ({ rid: specRid, branch: "master", tag, inputSpecs: [], outputSpecs: [{ datasetLocator: { datasetRid: output } }] });
	expect((await call(bob, "POST", "/build2/api/jobspecs/put-jobspecs2", { putJobSpecRequests: [spec(theirs, "bob-original")] })).status).toBe(200);
	denied(await call(alice, "POST", "/build2/api/jobspecs/put-jobspecs2", { putJobSpecRequests: [spec(mine, "alice-hijack")] }));
	denied(await call(alice, "POST", "/build2/api/jobspecs/put-historical-jobspec", { putJobSpecRequests: [spec(mine, "alice-hijack")] }));
	const read = (await (await call(bob, "GET", `/build2/api/jobspecs/${specRid}`)).json()) as { tag: string; outputSpecs: { datasetLocator: { datasetRid: string } }[] };
	expect(read.tag).toBe("bob-original");
	expect(read.outputSpecs[0].datasetLocator.datasetRid).toBe(theirs);
	expect((await call(bob, "POST", "/build2/api/jobspecs/put-jobspecs2", { putJobSpecRequests: [spec(theirs, "bob-update")] })).status).toBe(200);
	denied(await call(alice, "POST", "/build2/api/jobspecs/remove-jobspecs", { jobSpecRids: [specRid] }));
	const still = await call(bob, "GET", `/build2/api/jobspecs/${specRid}`);
	expect(((await still.json()) as { tag: string }).tag).toBe("bob-update");
	denied(await call(alice, "GET", `/build2/api/jobspecs/${specRid}`));
	expect(await (await call(alice, "POST", "/build2/api/jobspecs/get-jobspecs", { jobSpecRids: [specRid] })).text()).not.toContain("bob-update");
	expect(await (await call(alice, "POST", "/build2/api/jobspecs/get-historical-jobspecs", { jobSpecRids: [specRid] })).text()).not.toContain("bob-");
	expect(await (await call(alice, "GET", `/build2/api/jobspecs/get-historical-jobspec/${specRid}`)).text()).not.toContain("bob-");
	expect(await (await call(alice, "POST", "/build2/api/jobspecs/branches/master/connecting-jobspecs", { datasetRids: [theirs] })).text()).not.toContain("bob-update");
});

test("a job spec write cannot be attributed to another user", async () => {
	const mine = dataset(alice, "attrA");
	const specRid = `ri.foundry.main.job-spec.s23-attr-${suffix}`;
	const spec = { rid: specRid, branch: "master", inputSpecs: [], outputSpecs: [{ datasetLocator: { datasetRid: mine } }] };
	expect((await call(alice, "POST", "/build2/api/jobspecs/put-jobspecs-on-behalf-of", { putJobSpecRequests: [spec] }, { "On-Behalf-Of": bob.id })).status).toBeLessThan(300);
	const { kvGet } = await import("../db");
	const saved = await kvGet<{ entries: Array<[string, { updatedBy: string }]> }>("build2", "job-specs");
	expect(saved?.entries.find(([id]) => id === specRid)?.[1].updatedBy).toBe(alice.id);
});

test("job tracker and job search only list runs of datasets the caller can see", async () => {
	const hidden = dataset(bob, "runB");
	const visible = dataset(alice, "runA");
	const hiddenName = `s23-runB-${suffix}`;
	const asText = async (response: Response) => response.text();
	const builds = await asText(await call(alice, "POST", "/job-tracker/api/builds", { buildFilter: {} }));
	expect(builds).toContain(visible);
	expect(builds).not.toContain(hidden);
	expect(builds).not.toContain(hiddenName);
	const jobs = await asText(await call(alice, "POST", "/job-tracker/api/jobs", { jobFilter: {} }));
	expect(jobs).toContain(visible);
	expect(jobs).not.toContain(hidden);
	denied(await call(alice, "POST", "/job-tracker/api/builds", { buildFilter: { datasetRids: [hidden] } }));
	const summary = await asText(await call(alice, "POST", "/job-tracker/api/builds/summary", { buildFilter: {} }));
	expect(summary).not.toContain(hiddenName);
	const buildId = `ri.foundry.main.build.${hiddenName}-seed`;
	const jobId = `ri.foundry.main.job.${hiddenName}-seed`;
	denied(await call(alice, "GET", `/job-tracker/api/builds/${buildId}`));
	expect(await asText(await call(alice, "GET", `/job-tracker/api/stats/builds/${buildId}`))).not.toContain(jobId);
	denied(await call(alice, "POST", "/job-tracker/api/jobs/mostRecentJobsForDatasets", { datasetRids: [hidden] }));
	const metrics = await asText(await call(alice, "POST", "/job-tracker/api/metrics/jobs", { jobFilter: {} }));
	expect(metrics).not.toContain(hidden);
	const searched = await asText(await call(alice, "POST", "/job-tracker/api/searchV3/jobs", {}));
	expect(searched).toContain(visible);
	expect(searched).not.toContain(hidden);
	expect(searched).not.toContain(hiddenName);
	const bulk = await asText(await call(alice, "POST", "/job-tracker/api/searchV3/jobs/bulk", [{}]));
	expect(bulk).not.toContain(hiddenName);
	expect(await asText(await call(bob, "POST", "/job-tracker/api/builds", { buildFilter: {} }))).toContain(hidden);
});

test("job tracker driver logs need read access to the dataset", async () => {
	const secret = dataset(bob, "logB");
	const txn = transactions.find((item) => item.datasetRid === secret);
	if (!txn) throw new Error("missing transaction");
	const payload = { datasetRid: secret, transactionRid: txn.rid, logType: "DRIVER" };
	const stolen = await call(alice, "POST", "/job-tracker/api/jobs/driverLog", payload);
	denied(stolen);
	expect(await stolen.text()).not.toContain("SparkDriver");
	const own = await call(bob, "POST", "/job-tracker/api/jobs/driverLog", payload);
	expect(own.status).toBe(200);
	expect(await own.text()).toContain(`s23-logB-${suffix}`);
});
