import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const branch = "/branch-service/api";
const stemmaPullRequest = "/stemma-pull-request/api";
const call = async (prefix: string, path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;

test("branch protection reads and mutates resources, projects, policies, and repository branches", async () => {
	const resources = { requests: { "ri.dataset.one": { status: true }, "ri.dataset.two": { status: false } } };
	expect(await (await call(branch, "/branch/protection/batch-set", "POST", resources)).json()).toEqual({ results: { "ri.dataset.one": { status: true }, "ri.dataset.two": { status: false } }, unprocessedResources: {} });
	expect(await (await call(branch, "/branch/protection/batch-get", "PUT", { resourceRids: ["ri.dataset.one", "ri.dataset.two", "ri.dataset.three"] })).json()).toEqual({ results: { "ri.dataset.one": { status: true }, "ri.dataset.two": { status: false }, "ri.dataset.three": { status: false } }, unprocessedResources: {} });
	expect(await (await call(branch, "/branch/protection/batch-set", "POST", { requests: { "ri.dataset.one": { status: false } } })).json()).toEqual({ results: { "ri.dataset.one": { status: false } }, unprocessedResources: {} });
	expect(await (await call(branch, "/branch/protection/batch-get", "PUT", { resourceRids: ["ri.dataset.one"] })).json()).toEqual({ results: { "ri.dataset.one": { status: false } }, unprocessedResources: {} });

	expect((await call(branch, "/branch/protection/project/batch", "POST", { projects: { "ri.compass.project.demo": { autoProtectNewResources: true } } })).status).toBe(200);
	expect(await (await call(branch, "/branch/protection/project/batch", "PUT", { projectRids: ["ri.compass.project.demo"] })).json()).toMatchObject({ projects: { "ri.compass.project.demo": { autoProtectNewResources: true } }, unprocessedProjects: {} });
	const projectRid = `ri.compass.project.${crypto.randomUUID()}`;
	const policy = { projectRid, requirements: { mode: "REQUIRE_APPROVAL", contributorsCanApprove: false } };
	const create = await call(branch, "/branch/protection/project/policy/create", "POST", policy);
	expect(create.status).toBe(200);
	const created = await create.json();
	expect(created.requirements).toMatchObject(policy.requirements);
	expect(created.policyVersion).toBeString();
	expect((await call(branch, "/branch/protection/project/policy/create", "POST", policy)).status).toBe(409);
	const updated = await (await call(branch, "/branch/protection/project/policy/update", "POST", { ...policy, expectedPolicyVersion: created.policyVersion, requirements: { mode: "REQUIRE_APPROVAL", contributorsCanApprove: true } })).json();
	expect(updated.requirements.contributorsCanApprove).toBe(true);
	expect(updated.policyVersion).not.toBe(created.policyVersion);
	expect((await call(branch, "/branch/protection/project/batch", "POST", { projects: { [projectRid]: { autoProtectNewResources: false } } })).status).toBe(200);
	expect(await (await call(branch, "/branch/protection/project/batch", "PUT", { projectRids: [projectRid] })).json()).toMatchObject({ projects: { [projectRid]: { policy: updated } } });
	expect((await call(branch, "/branch/protection/project/policy/update", "POST", { ...policy, expectedPolicyVersion: created.policyVersion })).status).toBe(409);
	expect((await call(branch, "/branch/protection/project/policy", "DELETE", { projectRid: policy.projectRid, expectedPolicyVersion: updated.policyVersion })).status).toBe(200);
	expect((await call(branch, "/branch/protection/project/policy", "DELETE", { projectRid: policy.projectRid, expectedPolicyVersion: updated.policyVersion })).status).toBe(409);
	expect(await (await call(branch, "/branch/protection/project/batch", "PUT", { projectRids: [projectRid] })).json()).toEqual({ projects: { [projectRid]: { autoProtectNewResources: false } }, unprocessedProjects: {} });
	expect(await (await call(branch, "/branch/protection/project/batch", "POST", { projects: { [projectRid]: { autoProtectNewResources: true } } })).json()).toEqual({ projects: { [projectRid]: { autoProtectNewResources: true } }, unprocessedProjects: {} });

	expect((await call(stemmaPullRequest, `/repos/${repositoryRid}/master/protect`, "POST", {})).status).toBe(200);
	expect((await call(stemmaPullRequest, `/repos/v2/${repositoryRid}/release/protect`, "POST", { protectedBranchOptions: { allowForcePush: false } })).status).toBe(200);
	const listed = await (await call(stemmaPullRequest, `/repos/${repositoryRid}/protect/branches`, "GET")).json();
	expect(listed.map((value: { name: string }) => value.name).sort()).toEqual(["master", "release"]);
	const otherRepositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	expect(await (await call(stemmaPullRequest, "/repos/protect/branches/batch", "POST", { [repositoryRid]: ["master", "missing", "release"], [otherRepositoryRid]: ["master", "release"] })).json()).toEqual({ [repositoryRid]: ["master", "release"], [otherRepositoryRid]: [] });
	expect(await (await call(stemmaPullRequest, "/repos/protect/branches/batch", "POST", {})).json()).toEqual({});
	expect((await call(stemmaPullRequest, `/repos/${repositoryRid}/master/unprotect`, "POST")).status).toBe(200);
	expect(await (await call(stemmaPullRequest, "/repos/protect/branches/batch", "POST", { [repositoryRid]: ["master", "release"] })).json()).toEqual({ [repositoryRid]: ["release"] });
	expect((await call(stemmaPullRequest, `/repos/v2/${repositoryRid}/feature%2Fnew/protect`, "POST", { protectedBranchOptions: { allowForcePush: true } })).status).toBe(200);
	expect((await call(stemmaPullRequest, `/repos/${repositoryRid}/feature/new/unprotect`, "POST")).status).toBe(200);
	expect(await (await call(stemmaPullRequest, `/repos/${repositoryRid}/protect/branches`, "GET")).json()).toEqual([{ name: "release", protectedBranchOptions: { allowForcePush: false } }]);
	const stored = await kvGet<{ resources: Record<string, boolean>; branches: Record<string, unknown>; projects: Record<string, { autoProtectNewResources: boolean }> }>("branch-protection", "state");
	expect(stored?.resources["ri.dataset.one"]).toBe(false);
	expect(stored?.projects[projectRid]?.autoProtectNewResources).toBe(true);
	expect(stored?.branches[`${repositoryRid}:release`]).toEqual({ allowForcePush: false });
	expect(stored?.projects[projectRid]).not.toHaveProperty("policy");
	expect(await (await call(branch, "/branch/protection/project/batch", "PUT", { projectRids: [otherRepositoryRid] })).json()).toEqual({ projects: {}, unprocessedProjects: {} });
});

test("concurrent protection writes preserve both resources", async () => {
	const first = `ri.dataset.main.dataset.${crypto.randomUUID()}`;
	const second = `ri.dataset.main.dataset.${crypto.randomUUID()}`;
	const responses = await Promise.all([first, second].map((rid) => call(branch, "/branch/protection/batch-set", "POST", { requests: { [rid]: { status: true } } })));
	expect(responses.map((response) => response.status)).toEqual([200, 200]);
	const result = await call(branch, "/branch/protection/batch-get", "PUT", { resourceRids: [first, second] });
	expect(await result.json()).toEqual({ results: { [first]: { status: true }, [second]: { status: true } }, unprocessedResources: {} });
});
