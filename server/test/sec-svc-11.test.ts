import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { commitToBranch, dropRepository } from "../lib/code-repo";
import { type CurrentUser, userContext } from "../lib/current-user";
import { createObjective, createSubmission } from "../lib/objectives";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { objectTypeDefs, type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { commitVersion, registerVersion } from "../services/models";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.sec11-a-${suffix}`;
const projectB = `ri.compass.main.folder.sec11-b-${suffix}`;
const datasetA = `ri.foundry.main.dataset.sec11-a-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

let alice: CurrentUser;
let bob: CurrentUser;
let repositoryRid = "";
let containerRid = "";
let deploymentRid = "";
let objectiveRid = "";
let submissionRid = "";
let modelVersionRid = "";

const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

const resource = (rid: string, type: Resource["type"], parent: string | null, createdBy: string) => {
	const stamp = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy, createdAt: stamp, updatedAt: stamp });
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown, type = "application/json") => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": type },
		body: data === undefined ? undefined : typeof data === "string" ? data : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const a = await createUser({ username: `sec11-alice-${suffix}` });
	const b = await createUser({ username: `sec11-bob-${suffix}` });
	alice = as(a);
	bob = as(b);
	resource(projectA, "compass-project", "ri.compass.main.folder.0", a.id);
	resource(datasetA, "dataset", projectA, a.id);
	resource(projectB, "compass-project", "ri.compass.main.folder.0", b.id);

	repositoryRid = `ri.stemma.main.repository.sec11-${suffix}`;
	resource(repositoryRid, "code-repository", projectA, a.id);
	await commitToBranch(repositoryRid, "master", "initial", new Map([["secret.py", "alice secret"]]));
	const container = await (await call(alice, "POST", "/foundry-container-service/api/containers", { repositoryRid, parentRid: projectA })).json();
	containerRid = container.rid;
	const deployment = await (await call(alice, "POST", `/foundry-container-service/api/containers/${containerRid}/deployments`, {})).json();
	deploymentRid = deployment.deploymentRid;

	objectiveRid = userContext.run(alice, () => createObjective({ name: `sec11 objective ${suffix}`, parentRid: projectA })).rid;
	const version = await userContext.run(alice, () =>
		commitVersion(
			registerVersion({
				modelRid: `ri.models.main.model.sec11-${suffix}`,
				runRid: "run",
				trainerType: "linearRegression",
				runner: "builtin",
				metrics: { rmse: 0 },
				trainedRows: 1,
				artifact: { kind: "linear", task: "regression", target: "y", features: ["x"], time: null, means: [0], scales: [1], intercept: 1, weights: [42], horizon: 0, rows: 1, metrics: { rmse: 0 } },
			}),
		),
	);
	modelVersionRid = version.rid;
	submissionRid = userContext.run(alice, () => createSubmission(objectiveRid, { name: "candidate", modelRid: version.modelRid, modelVersionRid: version.rid })).rid;
});

afterAll(async () => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	if (repositoryRid) await dropRepository(repositoryRid);
});

test("a deletion context cannot be created or started against another user's project", async () => {
	const created = await call(bob, "POST", "/deletion-coordinator/api/deletion-contexts", {
		name: "takeover",
		seed: { type: "project", project: projectA },
	});
	expect([403, 404]).toContain(created.status);
	const preview = await call(bob, "PUT", "/deletion-coordinator/api/deletion-contexts/preview", {
		seed: { type: "project", project: projectA },
	});
	expect([403, 404]).toContain(preview.status);

	const mine = await call(bob, "POST", "/deletion-coordinator/api/deletion-contexts", {
		name: "own project",
		seed: { type: "project", project: projectB },
	});
	expect(mine.status).toBe(200);
	const context = await mine.json();
	const started = await call(alice, "POST", `/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(context.rid)}/start`);
	expect([403, 404]).toContain(started.status);
	expect(resources.some((item) => item.rid === projectB)).toBe(true);
	expect(resources.some((item) => item.rid === projectA)).toBe(true);
});

test("an enrollment-wide deletion context needs an administrator", async () => {
	const created = await call(bob, "POST", "/deletion-coordinator/api/deletion-contexts", {
		name: "wipe everything",
		seed: { type: "enrollment", enrollment: "ri.control-panel.main.enrollment.fossantir" },
	});
	expect([403, 404]).toContain(created.status);
});

test("deployment git refuses another user's deployment", async () => {
	const base = `/foundry-container-service/api/deployments/${deploymentRid}`;
	expect((await call(bob, "GET", `${base}/git/status`)).status).not.toBe(200);
	const read = await call(bob, "GET", `${base}/files/contents/secret.py`);
	expect(read.status).not.toBe(200);
	expect(await read.text()).not.toContain("alice secret");
	const write = await call(bob, "POST", `${base}/files/contents/secret.py`, "bob was here");
	expect(write.status).not.toBe(204);
	const sync = await call(bob, "POST", `${base}/git/sync`, { commitMessage: "hijack", files: ["*"] });
	expect(sync.status).not.toBe(200);
	expect((await call(alice, "GET", `${base}/git/status`)).status).toBe(200);
	expect(await (await call(alice, "GET", `${base}/files/contents/secret.py`)).text()).toBe("alice secret");
});

test("model release catalog refuses another user's objective", async () => {
	const root = `/foundry-ml/api/deployment/catalog/v1/objective/${objectiveRid}/releases`;
	const created = await call(alice, "POST", `${root}/v2`, { submissionRid, releaseName: `release-${suffix}` });
	expect(created.status).toBe(200);
	const release = await created.json();

	expect((await call(bob, "GET", `${root}/v2`)).status).not.toBe(200);
	expect((await call(bob, "GET", `${root}/${release.releaseRid}/v2`)).status).not.toBe(200);
	const download = await call(bob, "GET", `${root}/${release.releaseRid}/download`);
	expect(download.status).not.toBe(200);
	expect(await download.text()).not.toContain('"weights":[42]');
	const model = await call(bob, "POST", "/foundry-ml/api/deployment/catalog/v1/download/model", { modelVersionRid });
	expect(model.status).not.toBe(200);
	expect(await model.text()).not.toContain('"weights":[42]');
	const tagged = await call(bob, "POST", `${root}/tag/${release.releaseRid}`, { tagId: "PRODUCTION" });
	expect(tagged.status).not.toBe(200);
	const stolen = await call(bob, "POST", `${root}/v2`, { submissionRid, releaseName: `bob-${suffix}` });
	expect(stolen.status).not.toBe(200);
});

test("deployed app body routes refuse another user's app whatever the content type", async () => {
	const root = "/contour-backend-multiplexer/api";
	const created = await call(alice, "POST", `${root}/deployed-apps`, { displayName: `app-${suffix}`, parentFolderRid: projectA });
	expect(created.status).toBe(200);
	const app = (await created.json()).deployedAppRid;
	const update = { updates: [{ deployedAppRid: app, deployedApp: { computationParameters: { computationParamsV1: { authMode: "SCOPED_USER_TOKEN" } } } }] };
	expect((await call(bob, "PUT", `${root}/deployed-apps/bulk/update`, update, "text/plain")).status).not.toBe(204);
	const config = await (await call(alice, "GET", `${root}/deployed-apps/${app}`)).json();
	expect(config.computationParameters.computationParamsV1.authMode).toBe("NONE");
	const bulk = await call(bob, "PUT", `${root}/deployed-apps/bulk`, { deployedAppRids: [app] }, "text/plain");
	expect(await bulk.text()).not.toContain(app);
	expect((await call(bob, "PUT", `${root}/deployed-apps/source-change`, { deployedAppRid: app }, "text/plain")).status).not.toBe(204);
	expect((await call(bob, "POST", `${root}/module-group-multiplexer/jobs`, { deployedAppRid: app, queryType: "run" }, "text/plain")).status).not.toBe(200);
	expect((await call(bob, "POST", `${root}/module-group-multiplexer/deployed-apps/jobs/execute`, { deployedAppRid: app, queryType: "run" }, "text/plain")).status).not.toBe(409);
	expect((await call(alice, "PUT", `${root}/deployed-apps/bulk`, { deployedAppRids: [app] })).status).toBe(200);
});

test("detailed security policy is hidden for object types the caller cannot read", async () => {
	const typeId = `sec11type${suffix}`;
	const typeRid = `ri.ontology.main.object-type.${typeId}`;
	objectTypeDefs.push({ id: typeId, rid: typeRid, datasetRid: datasetA, primaryKey: "id", titleProperty: null, displayName: null, pluralDisplayName: null, properties: [] });
	attachPolicy(datasetA, "gps:view", { type: "markings", markings: { requiredMarkingIds: ["sec11-secret"] } });
	try {
		const path = "/objects-data-funnel/api/detailed-security-policy/current";
		const leaked = await call(bob, "POST", path, { objectTypes: [{ rid: typeRid }] }, "text/plain");
		expect(await leaked.text()).not.toContain("sec11-secret");
		const own = await (await call(alice, "POST", path, { objectTypes: [{ rid: typeRid }] })).json();
		expect(own.policies[0].policy.markings.requiredMarkingIds).toEqual(["sec11-secret"]);
	} finally {
		clearPolicies(datasetA);
		objectTypeDefs.splice(objectTypeDefs.findIndex((item) => item.rid === typeRid), 1);
	}
});

test("derived series artifacts cannot be created in or changed by another user's project", async () => {
	const root = "/ai-fde/api/derived-series";
	const value = { type: "derivedSeriesArtifactValue" };
	const made = await call(alice, "POST", `${root}/create`, { name: "series", value, parent: { folderRid: projectA } });
	expect(made.status).toBe(200);
	const rid = (await made.json()).derivedSeriesArtifactRid;
	const planted = await call(bob, "POST", `${root}/create`, { name: "planted", value, parent: { folderRid: projectA } }, "text/plain");
	expect(planted.status).not.toBe(200);
	const changed = await call(bob, "POST", `${root}/update`, { derivedSeriesArtifactRid: rid, value: { type: "derivedSeriesArtifactValue", changed: true } }, "text/plain");
	expect(changed.status).not.toBe(200);
	const status = await call(bob, "POST", `${root}/status`, { derivedSeriesArtifactRid: rid }, "text/plain");
	expect(status.status).not.toBe(200);
	const own = await call(alice, "POST", `${root}/update`, { derivedSeriesArtifactRid: rid, value });
	expect(own.status).toBe(200);
});
