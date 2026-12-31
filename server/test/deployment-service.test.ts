import { expect, test } from "bun:test";
import { pg } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { commitToBranch } from "../lib/code-repo";
import { type CurrentUser, userContext } from "../lib/current-user";
import { byRid } from "../lib/store";
import { dispatch, loadServices, type Service } from "../router";
import eddie from "../services/eddie";
import workspace, { containerProxyResponse } from "../services/code-workspaces";
import artifacts from "../services/artifacts";

const call = async (service: Service, method: string, suffix: string, payload?: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${suffix}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload ?? {} });
	if (!response) throw new Error(`unhandled ${method} ${service.prefix}${suffix}`);
	return response;
};

test("pipeline deployment lifecycle reads graph changes and persists deployments", async () => {
	const api = (method: string, path: string, payload?: unknown) => call(eddie, method, path, payload);
	const created = await (await api("POST", "/pipelines-v2/create-with-initial-display", { createRequest: { name: "deployment test" } })).json();
	const rid = created.pipeline.rid;
	const sandbox = created.initialSandbox.id;
	const pushed = await (await api("POST", `/pipelines-v2/${rid}/sandboxes/${sandbox}/push`, { message: "output", snapshot: { transforms: [], targets: [{ id: "output", source: { type: "dataset", dataset: { rid: "ri.foundry.main.dataset.orders" } }, target: { type: "dataset", dataset: { columns: [], relativePathToCreateAt: "Output" } } }] } })).json();
	const version = pushed.newVersionId;
	expect((await (await api("GET", `/deployment/${rid}/sandboxes/${sandbox}/changes/current`)).json()).changed).toBe(true);
	for (const path of [`/deployment/${rid}/sandboxes/${sandbox}/check-deployable`, `/deployment/${rid}/sandboxes/${sandbox}/check-proposed-deployable`]) {
		const check = await (await api("POST", path, { currentVersionId: version })).json();
		expect(check.deployable.targetBuildConstraints.targetsRequiredToBuild).toEqual([]);
	}
	expect((await (await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/check-deployable`, { currentVersionId: "stale" })).json()).type).toBe("notDeployable");
	expect((await (await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/acknowledge`, { acknowledgements: [{ type: "stateBreak" }] })).json()).acknowledged).toBe(1);
	for (const path of [`/deployment/${rid}/sandboxes/${sandbox}/deploy`, `/deployment/${rid}/sandboxes/${sandbox}/deploy-v2`]) {
		const result = await (await api("POST", path, { currentVersionId: version })).json();
		expect(path.endsWith("v2") ? result.result.type : result.type).toBe("succeeded");
	}
	const current = await (await api("GET", `/deployment/${rid}/sandboxes/${sandbox}/current`)).json();
	expect(current.deployment.builds[0].status).toBe("SUCCEEDED");
	expect((await (await api("GET", `/deployment/${rid}/sandboxes/${sandbox}/current/v2`)).json()).deployment.versionId).toBe(version);
	expect((await (await api("GET", `/deployment/${rid}/sandboxes/${sandbox}/changes/current`)).json()).changed).toBe(false);
	const statuses = await (await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/version/${version}/targets/status`)).json();
	expect(statuses.statuses.output.dataset.deployed.outputDatasetStatus.datasetRid).toBe(current.deployment.builds[0].datasetRid);
	for (const path of ["/deployment/deployments", "/deployment/deployments/v2"]) {
		const result = await (await api("POST", path, { pipelineRids: [rid] })).json();
		expect(result.deployments).toHaveLength(2);
		expect((await (await api("POST", path, { pipelineRids: [] })).json()).deployments).toEqual([]);
	}
	expect((await api("POST", `/deployment/${current.deployment.id}/pipelineRid/${rid}/cancel`)).status).toBe(200);
	expect((await (await api("GET", `/deployment/${rid}/sandboxes/${sandbox}/current/v2`)).json()).deployment.status.type).toBe("canceled");
	const rows = await pg`select value from kv where namespace = 'eddie' and key = 'pipeline-state'`;
	expect(rows[0].value.pipelines[rid].sandboxes[0].acknowledgements).toEqual([{ type: "stateBreak" }]);
	expect(rows[0].value.pipelines[rid].deployments.find((item: {id: string}) => item.id === current.deployment.id).status).toBe("canceled");
});

test("workspace deployment controls read state and pause invalidates proxy access", async () => {
	const api = (method: string, path: string, payload?: unknown) => call(workspace, method, path, payload);
	const repo = await (await call(artifacts, "PUT", "/repositories", { name: `workspace-${crypto.randomUUID().slice(0, 8)}`, parentCompassRid: "ri.compass.main.folder.proj-demo" })).json();
	await call(artifacts, "POST", `/repositories/${repo.artifactsRepositoryRid}/updateBacking`, { backingRepositoryRids: ["ri.artifacts.main.repository.backing"] });
	await commitToBranch(repo.artifactsRepositoryRid, "master", "add notebook", new Map([["demo.ipynb", "{}"]]));
	const container = await (await api("POST", "/containers", { name: "deployment test", type: "JUPYTER", repositoryRid: repo.artifactsRepositoryRid })).json();
	const deployed = await (await api("POST", `/containers/${container.rid}/deployments?branch=master`)).json();
	expect((await (await api("GET", `/deployments/${deployed.deploymentRid}`)).json()).containerRid).toBe(container.rid);
	expect((await (await api("GET", `/deployments/${deployed.deploymentRid}/feature-flags`)).json()).notebook).toBe(true);
	expect((await (await api("GET", `/deployments/${deployed.deploymentRid}/lineage`)).json()).repositoryRid).toBe(repo.artifactsRepositoryRid);
	expect((await (await api("GET", `/deployments/${deployed.deploymentRid}/live-deployments`)).json()).deployments).toHaveLength(1);
	expect((await (await api("GET", `/deployments/${deployed.deploymentRid}/startup-event/latest`)).json()).timestamp).toBe(deployed.createdAt);
	expect((await api("POST", `/deployments/${deployed.deploymentRid}/session`, { idleTimeout: 120 })).status).toBe(204);
	expect((await (await api("GET", `/deployments/${deployed.deploymentRid}/session`)).json()).idleTimeout).toBe(120);
	expect((await (await api("POST", `/deployments/${deployed.deploymentRid}/refresh-backing-repositories`)).json()).backingRepositoryRids).toEqual(["ri.artifacts.main.repository.backing"]);
	const paths = await (await api("GET", `/deployments/${deployed.deploymentRid}/path-statuses?paths=missing.ipynb&paths=demo.ipynb`)).json();
	expect(paths.statuses).toEqual({
		"missing.ipynb": { exists: false, status: "NOT_FOUND" },
		"demo.ipynb": { exists: true, status: "AVAILABLE" },
	});
	expect((await api("POST", `/deployments/${deployed.deploymentRid}/pause`)).status).toBe(204);
	expect((await (await api("GET", `/deployments/${deployed.deploymentRid}/live-deployments`)).json()).deployments).toEqual([]);
	const proxyUrl = new URL(deployed.url);
	expect((await containerProxyResponse(proxyUrl, new Request(proxyUrl)))?.status).toBe(403);
	expect((await api("DELETE", `/deployments/${deployed.deploymentRid}`)).status).toBe(204);
	expect((await api("GET", `/deployments/${deployed.deploymentRid}`)).status).toBe(404);
	expect((await api("GET", `/deployments/${deployed.deploymentRid}/session`)).status).toBe(404);
});

test("pipeline deployment rejects stale versions, filters by id and reports missing sandboxes", async () => {
	const api = (method: string, path: string, payload?: unknown) => call(eddie, method, path, payload);
	const created = await (await api("POST", "/pipelines-v2/create-with-initial-display", { createRequest: { name: "deployment edge" } })).json();
	const rid = created.pipeline.rid;
	const sandbox = created.initialSandbox.id;
	const targets = [{ id: "edge-out", source: { type: "dataset", dataset: { rid: "ri.foundry.main.dataset.orders" } }, target: { type: "dataset", dataset: { columns: [], relativePathToCreateAt: "EdgeOutput" } } }];
	const first = (await (await api("POST", `/pipelines-v2/${rid}/sandboxes/${sandbox}/push`, { message: "one", snapshot: { transforms: [], targets } })).json()).newVersionId;
	expect((await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/deploy-v2`, { currentVersionId: "not-the-head" })).status).toBe(409);
	expect((await (await api("GET", `/deployment/${rid}/sandboxes/${sandbox}/current/v2`)).json()).deployment).toBeNull();
	await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/deploy-v2`, { currentVersionId: first });
	const second = (await (await api("POST", `/pipelines-v2/${rid}/sandboxes/${sandbox}/push`, { message: "two", snapshot: { transforms: [], targets: [...targets, { ...targets[0], id: "edge-out-2", target: { type: "dataset", dataset: { columns: [], relativePathToCreateAt: "EdgeOutput2" } } }] } })).json()).newVersionId;
	const changes = await (await api("GET", `/deployment/${rid}/sandboxes/${sandbox}/changes/current`)).json();
	expect(changes.deployedVersionId).toBe(first);
	expect(changes.currentVersionId).toBe(second);
	expect(changes.changed).toBe(true);
	const stale = await (await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/check-deployable`, { currentVersionId: first })).json();
	expect(stale.type).toBe("notDeployable");
	expect(stale.notDeployable.errors).toHaveLength(1);
	expect(stale.notDeployable.supportedStateOverrides.supportedStateStrategyOverrides).toEqual([]);
	const fresh = await (await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/check-proposed-deployable`, { currentVersionId: second })).json();
	expect(fresh.type).toBe("deployable");
	await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/deploy`, { currentVersionId: second });
	const all = await (await api("POST", "/deployment/deployments/v2", { pipelineRids: [rid] })).json();
	expect(all.deployments).toHaveLength(2);
	const only = await (await api("POST", "/deployment/deployments", { pipelineRids: [rid], deploymentIds: [all.deployments[1].id] })).json();
	expect(only.deployments.map((item: { versionId: string }) => item.versionId)).toEqual([first]);
	const firstStatuses = await (await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/version/${first}/targets/status`)).json();
	expect(Object.keys(firstStatuses.statuses)).toEqual(["edge-out"]);
	expect(Object.keys((await (await api("POST", `/deployment/${rid}/sandboxes/${sandbox}/version/unknown/targets/status`)).json()).statuses)).toEqual([]);
	expect((await api("GET", `/deployment/${rid}/sandboxes/missing-sandbox/current`)).status).toBe(404);
	expect((await api("POST", `/deployment/missing-deployment/pipelineRid/${rid}/cancel`)).status).toBe(404);
});

type TargetStatus = { dataset: { type: string; deployed?: { outputDatasetStatus: { jobSpecLogicStatus: { type: string }; buildStatus: { batch: { lastSuccessfulBuild: { buildRid: string; logicStatus: { type: string } } | null } } } } } };

const groupedOutputs = (transforms: unknown[] = []) => ({
	transforms,
	targets: ["one", "two", "three"].map((id) => ({ id, source: { type: "dataset", dataset: { rid: "ri.foundry.main.dataset.orders" } }, target: { type: "dataset", dataset: { columns: [], relativePathToCreateAt: `Selection-${id}` } } })),
	targetSettings: { jobGroupings: [{ id: "group", targets: ["one", "two"] }] },
});

test("pipeline deployment builds only the selected outputs and reports what each output ran", async () => {
	const api = (method: string, path: string, payload?: unknown) => call(eddie, method, path, payload);
	const created = await (await api("POST", "/pipelines-v2/create-with-initial-display", { createRequest: { name: "deployment selection" } })).json();
	const rid = created.pipeline.rid;
	const base = `/deployment/${rid}/sandboxes/${created.initialSandbox.id}`;
	const push = async (snapshot: unknown) => (await (await api("POST", `/pipelines-v2/${rid}/sandboxes/${created.initialSandbox.id}/push`, { message: "push", snapshot })).json()).newVersionId as string;
	const statuses = async (version: string) => (await (await api("POST", `${base}/version/${version}/targets/status`)).json()).statuses as Record<string, TargetStatus>;
	const first = await push(groupedOutputs());
	expect((await statuses(first)).one.dataset.type).toBe("notDeployed");

	const unknown = { type: "jobGroupings", jobGroupings: { jobGroupings: ["missing"], ungroupedTargets: [] } };
	const refused = await (await api("POST", `${base}/check-deployable`, { currentVersionId: first, targetBuildSelection: unknown })).json();
	expect(refused.notDeployable.errors.map((error: { type: string }) => error.type)).toEqual(["invalidTargetBuildSelection"]);
	expect((await api("POST", `${base}/deploy-v2`, { currentVersionId: first, targetBuildSelection: unknown })).status).toBe(400);
	expect((await statuses(first)).one.dataset.type).toBe("notDeployed");

	const groupings = await (await api("POST", "/pipelines-v2/resolve-job-groupings", { pipelineRid: rid })).json();
	expect(groupings.jobGroupings).toEqual([
		{ type: "userDefined", userDefined: { jobGroupingId: "group", pipelineTargetIds: ["one", "two"] } },
		{ type: "backendDefault", backendDefault: { pipelineTargetIds: ["three"] } },
	]);

	await api("POST", `${base}/deploy-v2`, { currentVersionId: first, targetBuildSelection: { type: "jobGroupings", jobGroupings: { jobGroupings: ["group"], ungroupedTargets: [] } } });
	const { deployment } = await (await api("GET", `${base}/current/v2`)).json();
	expect(deployment.builds.map((build: { targetId: string; status: string }) => [build.targetId, build.status])).toEqual([["one", "SUCCEEDED"], ["two", "SUCCEEDED"], ["three", "NOT_BUILT"]]);
	const built = await statuses(first);
	expect(built.one.dataset.deployed?.outputDatasetStatus.buildStatus.batch.lastSuccessfulBuild?.buildRid).toBe(deployment.builds[0].buildRid);
	expect(built.three.dataset.deployed?.outputDatasetStatus.jobSpecLogicStatus.type).toBe("upToDate");
	expect(built.three.dataset.deployed?.outputDatasetStatus.buildStatus.batch.lastSuccessfulBuild).toBeNull();

	const second = await push(groupedOutputs([{ id: "changed" }]));
	expect((await statuses(second)).one.dataset.deployed?.outputDatasetStatus.jobSpecLogicStatus.type).toBe("outOfDate");
	await api("POST", `${base}/deploy-v2`, { currentVersionId: second, targetBuildSelection: { type: "none", none: {} } });
	const deployedOnly = (await statuses(second)).one.dataset.deployed?.outputDatasetStatus;
	expect(deployedOnly?.jobSpecLogicStatus.type).toBe("upToDate");
	expect(deployedOnly?.buildStatus.batch.lastSuccessfulBuild?.logicStatus.type).toBe("outOfDate");
});

test("a user from another organization can neither read nor deploy a pipeline", async () => {
	await loadServices();
	const suffix = crypto.randomUUID().slice(0, 8);
	const [owner, outsider] = (await Promise.all([createUser({ username: `deploy-own-${suffix}` }), createUser({ username: `deploy-out-${suffix}` })])).map(
		(user): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false }),
	);
	const created = await (await call(eddie, "POST", "/pipelines-v2/create-with-initial-display", { createRequest: { name: "deployment access" } })).json();
	const rid = created.pipeline.rid;
	const orgRid = `ri.multipass..organization.deploy-${suffix}`;
	createOrganization("deployment access org", orgRid);
	setOrganizationMembers(orgRid, [owner.id]);
	const resource = byRid(rid);
	if (!resource) throw new Error("pipeline is not a resource");
	Object.assign(resource, { organization: orgRid });
	const as = (user: CurrentUser, method: string, path: string, payload?: unknown) =>
		userContext.run(user, async () => {
			const url = new URL(`http://localhost/eddie/api/deployment${path}`);
			const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
			return { status: response?.status ?? 0, body: await response?.json() };
		});
	const base = `/${rid}/sandboxes/${created.initialSandbox.id}`;
	expect((await as(outsider, "GET", `${base}/current/v2`)).status).toBe(404);
	expect((await as(outsider, "POST", `${base}/deploy-v2`, {})).status).toBe(404);
	expect((await as(owner, "GET", `${base}/current/v2`)).body).toEqual({ deployment: null });
	expect((await as(owner, "POST", `${base}/deploy-v2`, {})).status).toBe(200);
	const listed = async (user: CurrentUser) => (await as(user, "POST", "/deployments/v2", {})).body.deployments.filter((item: { pipelineRid: string }) => item.pipelineRid === rid);
	expect(await listed(owner)).toHaveLength(1);
	expect(await listed(outsider)).toHaveLength(0);
});
