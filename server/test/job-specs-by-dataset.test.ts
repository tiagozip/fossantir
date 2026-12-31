import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;
const project = `ri.compass.main.folder.a17-${suffix}`;
const datasetRid = `ri.foundry.main.dataset.a17-${suffix}`;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};
const read = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await call(user, method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = as(await createUser({ username: `a17-owner-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `a17-viewer-${suffix}`, isAdmin: false }));
	outsider = as(await createUser({ username: `a17-outsider-${suffix}`, isAdmin: false }));
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `a17-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	resources.push({ rid: datasetRid, name: `a17-${suffix}`, type: "dataset", parent: project, createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const base = "/build2/api/jobspecs";
const spec = (query: string) => ({
	workerType: "SQL",
	branch: "develop",
	inputSpecs: [],
	outputSpecs: [{ datasetLocator: { datasetRid } }],
	computationParameters: { query },
});

test("a saved job spec is what the dataset page loads, on the branch and through fallbacks", async () => {
	const [first] = await read(owner, "POST", `${base}/put-jobspecs2`, { putJobSpecRequests: [spec("select 1")] });
	const lookup = (branch: string, branches: string[] = []) => read(owner, "POST", `${base}/get-jobspecs-for-datasets`, { datasetRids: [datasetRid], branch, branchFallbacks: { branches } });
	expect((await lookup("develop"))[datasetRid].jobSpec.rid).toBe(first);
	expect((await lookup("feature"))[datasetRid]).toBeUndefined();
	expect((await lookup("feature", ["develop"]))[datasetRid].jobSpec.rid).toBe(first);
	const single = await read(owner, "POST", `${base}/get-jobspec-for-dataset`, { datasetRid, branch: "feature", branchFallbacks: { branches: ["develop"] } });
	expect(single.jobSpec.computationParameters.query).toBe("select 1");
	const aligned = await read(owner, "POST", `${base}/get-jobspecs-for-datasets-and-branches`, [
		{ datasetRid, branch: "feature", branchFallbacks: { branches: [] } },
		{ datasetRid, branch: "feature", branchFallbacks: { branches: ["develop"] } },
	]);
	expect(aligned[0]).toBeNull();
	expect(aligned[1].jobSpec.rid).toBe(first);
	expect((await read(owner, "GET", `${base}/datasets/${datasetRid}`)).map((item: { jobSpec: { rid: string } }) => item.jobSpec.rid)).toContain(first);
	expect(await read(owner, "POST", `${base}/get-branches`, { datasetRid })).toContain("develop");
	expect(await read(owner, "POST", `${base}/has-job-spec-with-sever`, { datasetRid, branch: "develop" })).toBe(true);
	const [second] = await read(owner, "POST", `${base}/put-jobspecs2`, { putJobSpecRequests: [spec("select 2")] });
	expect((await lookup("develop"))[datasetRid].jobSpec.computationParameters.query).toBe("select 2");
	expect((await call(viewer, "POST", `${base}/remove-jobspecs2`, { jobSpecRids: [second] })).status).toBe(403);
	expect((await call(owner, "POST", `${base}/remove-jobspecs2`, { jobSpecRids: [second] })).status).toBe(204);
	expect((await lookup("develop"))[datasetRid]).toBeUndefined();
	expect(await read(owner, "POST", `${base}/has-job-spec-with-sever`, { datasetRid, branch: "develop" })).toBe(false);
});

test("a user without access to the dataset cannot load its job spec", async () => {
	await read(owner, "POST", `${base}/put-jobspecs2`, { putJobSpecRequests: [spec("select secret")] });
	expect((await call(outsider, "POST", `${base}/get-jobspec-for-dataset`, { datasetRid, branch: "develop" })).status).toBe(403);
	expect((await call(outsider, "GET", `${base}/datasets/${datasetRid}`)).status).toBe(403);
	expect((await read(viewer, "POST", `${base}/get-jobspec-for-dataset`, { datasetRid, branch: "develop" })).jobSpec.computationParameters.query).toBe("select secret");
});
