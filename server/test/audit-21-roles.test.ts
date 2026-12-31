import { afterAll, beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { startExperiment } from "../lib/model-studio-runner";
import { createObjective, objectives } from "../lib/objectives";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.audit21-${suffix}`;
const hiddenProject = `ri.compass.main.folder.audit21-hidden-${suffix}`;
const dataset = `ri.foundry.main.dataset.audit21-${suffix}`;
const model = `ri.models.main.model.audit21-${suffix}`;
const hiddenModel = `ri.models.main.model.audit21-hidden-${suffix}`;
const admin: CurrentUser = { ...fallbackUser, isAdmin: true };
let alice: CurrentUser;
let viewer: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const add = (rid: string, type: Resource["type"], parent: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").at(-1) as string, type, parent, createdBy: alice.id, createdAt: now, updatedAt: now });
};

beforeAll(async () => {
	const user = async (name: string): Promise<CurrentUser> => {
		const created = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
		return { id: created.id, username: created.username, displayName: created.username, email: "", isAdmin: false };
	};
	alice = await user("audit21-alice");
	viewer = await user("audit21-viewer");
	add(project, "compass-project", "ri.compass.main.folder.0");
	add(hiddenProject, "compass-project", "ri.compass.main.folder.0");
	add(dataset, "dataset", project);
	add(model, "model", project);
	add(hiddenModel, "model", hiddenProject);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	state.roleGrants[hiddenProject] = [{ role: "compass:manage", principal: { type: "USER", id: alice.id } }];
	await loadServices();
});

afterAll(async () => {
	delete state.roleGrants[project];
	delete state.roleGrants[hiddenProject];
	for (const rid of [project, hiddenProject, dataset, model, hiddenModel]) {
		const index = resources.findIndex((item) => item.rid === rid);
		if (index >= 0) resources.splice(index, 1);
	}
});

const compass = "/compass/api";
const viewerReads: [string, unknown, (body: any) => void][] = [
	[`${compass}/hierarchy/v2/batch/projects`, [project], (body) => expect(body[project].resource.rid).toBe(project)],
	[`${compass}/hierarchy/v2/batch/projects-v3`, [project], (body) => expect(body[project].resource.rid).toBe(project)],
	[`${compass}/hierarchy/v2/batch/resources/projects`, [dataset], (body) => expect(body[dataset]).toBe(project)],
	[`${compass}/hierarchy/v2/batch/resources/enrollments`, [dataset], (body) => expect(typeof body[dataset]).toBe("string")],
	[`${compass}/hierarchy/v2/batch/namespaces/resources`, [dataset], (body) => expect(body[dataset]).toBe("ri.compass.main.folder.0")],
	[`${compass}/hierarchy/v2/roles/effective/grants`, [dataset], (body) => expect(body.effectiveRoleGrants[dataset]).toHaveLength(2)],
	[`${compass}/hierarchy/v2/roles/effective/principals`, { resourceRids: [dataset] }, (body) => expect(body.effectiveRoles[dataset]).toEqual(["compass:view"])],
	[`${compass}/batch/tags/resources`, [dataset], (body) => expect(body[dataset]).toEqual([])],
	[`${compass}/projects/previews/batch-get/granted-roles`, [project], (body) => expect(body[project]).toContain("compass:view")],
	["/foundry-dependency-service/api/dependencies/get-dependencies", { dependentRid: dataset }, (body) => expect(body.dependencies).toEqual([])],
	["/foundry-dependency-service/api/dependencies/batch-get-dependencies", { requests: [{ dependentRid: dataset }] }, (body) => expect(body.responses).toHaveLength(1)],
	["/foundry-dependency-service/api/dependencies/get-tagged-dependents-all-versions", { dependencyRid: dataset }, (body) => expect(body.dependents).toEqual([])],
	["/foundry-dependency-service/api/dependencies/batch-get-tagged-dependents-all-versions", { requests: [{ dependencyRid: dataset }] }, (body) => expect(body.responses).toHaveLength(1)],
	["/foundry-dependency-service/api/dependencies/get-tagged-dependents-at-dependency-version", { dependencyRid: dataset }, (body) => expect(body.dependents).toEqual([])],
	["/foundry-dependency-service/api/dependencies/batch-get-tagged-dependents-at-dependency-version", { requests: [{ dependencyRid: dataset }] }, (body) => expect(body.responses).toHaveLength(1)],
];

for (const [path, input, check] of viewerReads)
	test(`a viewer can call the read operation PUT ${path}`, async () => {
		const response = await call(viewer, "PUT", path, input);
		expect(response.status).toBe(200);
		check(response.body);
		const swapped = JSON.parse(JSON.stringify(input).replaceAll(project, hiddenProject).replaceAll(dataset, hiddenModel));
		expect((await call(viewer, "PUT", path, swapped)).status).toBe(403);
	});

test("a viewer still cannot use PUT operations that write", async () => {
	expect((await call(viewer, "PUT", `${compass}/hierarchy/v2/projects/${project}`, { name: "taken" })).status).toBe(403);
	expect((await call(viewer, "PUT", `${compass}/projects/${project}/preview`, { longDescription: "taken" })).status).toBe(403);
	expect((await call(viewer, "PUT", `${compass}/tags/resources/${dataset}`, { tagsDiff: {} })).status).toBe(403);
});

test("a viewer reads evaluation results but cannot start a run", async () => {
	const base = "/foundry-evals/api/evals";
	const created = await call(alice, "PUT", `${base}/config/v2/create`, { name: `audit21-${suffix}`, parentFolderRid: project, evaluationSuite: { testCases: [], evaluators: [] } });
	expect(created.status).toBe(200);
	const suite = created.body.success.rid;
	const resource = resources.find((item) => item.rid === suite);
	if (!resource) throw new Error("the suite is not a compass resource");
	resource.parent = project;
	for (const path of [`v2/${suite}/history`, `v3/${suite}/history`, `v3/${suite}/suggestedExecutionScope`])
		expect((await call(viewer, "PUT", `${base}/execute/${path}`, {})).status).toBe(200);
	expect((await call(viewer, "PUT", `${base}/execute/v3/${suite}/run`, {})).status).toBe(403);
	expect((await call(viewer, "PUT", `${base}/execute/v2/${suite}/runLive`, {})).status).toBe(403);
	resource.parent = hiddenProject;
	expect((await call(viewer, "PUT", `${base}/execute/v3/${suite}/history`, {})).status).toBe(403);
});

test("a saved project overview shows up in the project list previews", async () => {
	expect((await call(alice, "PUT", `${compass}/projects/${project}/preview`, { longDescription: "Read me first" })).status).toBe(204);
	expect((await call(viewer, "GET", `${compass}/projects/${project}/preview`)).body.longDescription).toBe("Read me first");
	const batch = await call(viewer, "POST", `${compass}/projects/previews/batch-get`, [project]);
	expect(batch.body[project].longDescription).toBe("Read me first");
});

test("experiments follow the access of their model and only its editors can write", async () => {
	const base = "/models/api/experiments";
	const secret = (await call(alice, "POST", base, { name: "secret", modelRid: hiddenModel, tags: ["secret-tag"] })).body.rid;
	const shared = (await call(alice, "POST", base, { name: "shared", modelRid: model })).body.rid;
	await call(alice, "POST", `${base}/${secret}/log/parameters`, { parameters: { [`secret-${suffix}`]: 1 } });
	await call(alice, "POST", `${base}/${secret}/log/series/batch`, { series: { [`loss-${suffix}`]: [{ step: 0, value: 1 }] } });
	expect((await call(viewer, "GET", `${base}/${secret}`)).status).toBe(403);
	expect((await call(viewer, "GET", `${base}/${shared}`)).status).toBe(200);
	expect((await call(viewer, "GET", `${base}/llm/${secret}/context`)).status).toBe(403);
	expect((await call(viewer, "GET", `${base}?experimentRids=${secret}`)).body.experiments).toEqual({});
	expect((await call(viewer, "POST", `${base}/series/read/v2`, { experiments: [secret], series: { [`loss-${suffix}`]: [] } })).body.experiments).toEqual({});
	expect((await call(viewer, "POST", `${base}/artifacts/table/read`, { experimentRid: secret, artifactName: "x" })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/search/v2/get-parameters`, {})).body.parameters).not.toContain(`secret-${suffix}`);
	expect((await call(viewer, "POST", `${base}/search/v2/get-series`, {})).body.series).not.toContain(`loss-${suffix}`);
	const listed = (await call(viewer, "POST", `${base}/list?pageSize=500`, {})).body.experiments.map((item: { rid: string }) => item.rid);
	expect(listed).toContain(shared);
	expect(listed).not.toContain(secret);
	expect((await call(viewer, "POST", `${base}/${shared}/tag`, { tags: ["x"] })).status).toBe(403);
	expect((await call(viewer, "DELETE", `${base}/${shared}/tag`, { tags: ["x"] })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/${shared}/log/parameters`, { parameters: { x: 1 } })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/initialize-staged/${shared}`, { name: "taken" })).status).toBe(403);
	expect((await call(viewer, "PUT", `${base}/llm/${shared}/context`, { context: "taken" })).status).toBe(403);
	const loose = (await call(alice, "POST", base, { name: "loose" })).body.rid;
	expect((await call(viewer, "POST", `${base}/${loose}/tag`, { tags: ["x"] })).status).toBe(403);
	expect((await call(alice, "POST", `${base}/${loose}/tag`, { tags: ["x"] })).status).toBe(204);
	expect((await call(alice, "GET", `${base}/${loose}`)).body.tags).toEqual(["x"]);
});

test("writing context on a training run keeps one read only entry", async () => {
	const base = "/models/api/experiments";
	const { rid: runRid } = await startExperiment("TABULAR_REGRESSION", { customConfig: { folds: 99 }, outputs: { model: { model: { modelRid: model } } } });
	expect((await call(alice, "PUT", `${base}/llm/${runRid}/context`, { context: "tuned by hand" })).status).toBe(204);
	expect((await call(alice, "GET", `${base}/llm/${runRid}/context`)).body.context).toBe("tuned by hand");
	const listed = (await call(alice, "POST", `${base}/list?pageSize=500`, { modelRid: model })).body.experiments.map((item: { rid: string }) => item.rid);
	expect(listed.filter((rid: string) => rid === runRid)).toHaveLength(1);
	expect((await call(alice, "POST", `${base}/${runRid}/tag`, { tags: ["x"] })).status).toBe(400);
});

test("section snapshots are readable only by people who can read their parent", async () => {
	const base = "/hubble-server/api/section-snapshots/snapshot";
	const { rid } = (await call(alice, "POST", `${base}?parentRid=${hiddenProject}`, { text: "private" })).body;
	expect((await call(alice, "GET", `${base}/${rid}`)).status).toBe(200);
	expect((await call(viewer, "GET", `${base}/${rid}`)).status).toBe(403);
	expect((await call(viewer, "GET", `${base}/${rid}/1`)).status).toBe(403);
});

test("identity provider organization rules are admin only and absent until saved", async () => {
	const base = `/control-panel/api/organization-triaging/providers/ri.multipass..provider.${suffix}`;
	for (const kind of ["groups", "users"]) {
		const rules = kind === "groups" ? { rules: [], fallbackOrganizations: ["org-a"] } : { rules: [], fallbackOrganization: "org-a" };
		for (const method of ["GET", "PUT", "DELETE"])
			expect((await call(viewer, method, `${base}/${kind}`, method === "PUT" ? rules : undefined)).status).toBe(403);
		expect((await call(admin, "GET", `${base}/${kind}`)).body ?? undefined).toBeUndefined();
		await call(admin, "PUT", `${base}/${kind}`, rules);
		expect((await call(admin, "GET", `${base}/${kind}`)).body).toEqual(rules);
		await call(admin, "DELETE", `${base}/${kind}`);
		expect((await call(admin, "GET", `${base}/${kind}`)).body ?? undefined).toBeUndefined();
	}
});

test("checkpoint records are visible to their author and to admins", async () => {
	const base = "/checkpoints/api/checkpoints";
	const type = `AUDIT_${suffix}`;
	const { checkpointRid } = (await call(alice, "POST", `${base}/createCheckpoints`, { createCheckpointRequests: [{ type, justifications: [] }] })).body.checkpoints[0];
	try {
		for (const path of ["getAll", "getRecords", "searchRecords"]) {
			const read = async (user: CurrentUser) => (await call(user, "POST", `${base}/${path}`, { checkpointRids: [checkpointRid] })).body.checkpoints;
			expect(await read(alice)).toHaveLength(1);
			expect(await read(admin)).toHaveLength(1);
			expect(await read(viewer)).toEqual([]);
		}
	} finally {
		await pg`delete from checkpoint_records where rid = ${checkpointRid}`;
	}
});

test("checkpoint scopes match the requested scope type and operation", async () => {
	const path = "/checkpoints/api/checkpoints/getScopesForConfigOperations";
	const types = async (user: CurrentUser, scopeType: string, operation: string) =>
		(await call(user, "POST", path, { scopeType, operations: [operation] })).body.scopes.map((scope: { scopeRid: { type: string } }) => scope.scopeRid.type);
	expect(await types(admin, "USER_SCOPED", "CREATE")).toEqual(["organizationRid"]);
	const namespaces = await types(admin, "RESOURCE_SCOPED", "CREATE");
	expect(namespaces.length).toBeGreaterThan(0);
	expect(new Set(namespaces)).toEqual(new Set(["namespaceRid"]));
	expect(await types(viewer, "USER_SCOPED", "CREATE")).toEqual([]);
	expect(await types(viewer, "USER_SCOPED", "READ")).toEqual(["organizationRid"]);
});

test("objective deployments match the client shape and follow objective access", async () => {
	const base = "/foundry-ml/api/deployment/management/v1";
	const objective = await userContext.run(alice, async () => createObjective({ name: `audit21-${suffix}`, parentRid: project }));
	const at = `${base}/objective/${objective.rid}/deployments`;
	try {
		const deploymentSystem = { type: "live", live: {} };
		const subscriptionType = { type: "tag", tag: "PRODUCTION" };
		const created = await call(alice, "POST", `${at}/create/v2`, { name: "Live", description: "", deploymentSystem, subscriptionType, runtimeConfiguration: { type: "liveV2", liveV2: {} } });
		const { deploymentRid } = created.body;
		const [listed] = (await call(viewer, "GET", `${at}/v4`)).body;
		expect(listed).toMatchObject({ deploymentRid, objectiveRid: objective.rid, enabled: true, deploymentSystem, subscriptionType, creationUserId: alice.id, lastUpdatedUserId: alice.id });
		expect(Date.parse(listed.creationDate)).not.toBeNaN();
		expect(Array.isArray((await call(viewer, "GET", `${at}/external`)).body)).toBe(true);
		const published = await call(alice, "POST", `${at}/${deploymentRid}/function`, { name: "Predict", apiName: "predict", functionVersionParameters: { version: "1.2.0", isRowWise: true } });
		const locator = published.body.functionVersionLocator;
		expect(locator.functionVersion).toBe("1.2.0");
		expect((await call(alice, "POST", `${at}/${deploymentRid}/function/${locator.functionRid}`, { version: "1.3.0" })).body.functionVersionLocator).toEqual({ functionRid: locator.functionRid, functionVersion: "1.3.0" });
		expect((await call(viewer, "GET", `${base}/deployments/${deploymentRid}/details/v5`)).body.deploymentSystem.live.functionVersionLocator.functionVersion).toBe("1.3.0");
		expect((await call(viewer, "PUT", `${base}/deployments/${deploymentRid}/expirationDate`, "2030-01-01T00:00:00Z")).status).toBe(403);
		const resource = resources.find((item) => item.rid === objective.rid);
		if (resource) resource.parent = hiddenProject;
		expect((await call(viewer, "GET", `${base}/deployments/${deploymentRid}/details/v5`)).status).toBe(403);
		expect((await call(alice, "DELETE", `${at}/${deploymentRid}`)).status).toBe(204);
		expect((await call(alice, "POST", `${base}/objective/ri.foundry-ml.main.modeling-objective.${crypto.randomUUID()}/deployments/create/v2`, { name: "orphan" })).status).toBe(404);
	} finally {
		objectives.splice(objectives.indexOf(objective), 1);
		const index = resources.findIndex((item) => item.rid === objective.rid);
		if (index >= 0) resources.splice(index, 1);
	}
});
