import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });
const pinDataset = `ri.foundry.main.dataset.s28pin${suffix}`;
const metricInput = `ri.foundry.main.dataset.s28in${suffix}`;
const metricSet = `ri.foundry.main.dataset.s28ms${suffix}`;
let alice: CurrentUser;
let bob: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

const addResource = (rid: string, type: Resource["type"], createdBy: string, name: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name, type, parent: "ri.compass.main.folder.0", createdBy, createdAt: now, updatedAt: now });
};

beforeAll(async () => {
	const a = await createUser({ username: `s28t-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `s28t-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`s28t-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`s28t-org-b-${suffix}`).rid, [b.id]);
	addResource(pinDataset, "dataset", a.id, `s28-pin-${suffix}`);
	addResource(metricInput, "dataset", a.id, `s28-in-${suffix}`);
	addResource(metricSet, "dataset", a.id, `s28-ms-${suffix}`);
	await loadServices();
});

test("experiments created through experiment-set belong to the creator's organization", async () => {
	const created = await call(alice, "POST", "/models/api/experiments/experiment-set", { experiments: [{ name: `s28-${suffix}`, tags: ["a"] }] });
	expect(created.status).toBe(200);
	const [rid] = ((await created.json()) as { experimentRids: string[] }).experimentRids;
	expect((await call(alice, "GET", `/models/api/experiments/${rid}`)).status).toBe(200);
	const foreign = await call(bob, "GET", `/models/api/experiments/${rid}`);
	expect(foreign.status).toBe(404);
	const write = await call(bob, "POST", `/models/api/experiments/${rid}/log/parameters`, { parameters: { poisoned: 1 } });
	expect(write.status).toBe(404);
});

test("evaluation sets and evaluations belong to the creator's organization", async () => {
	const set = await call(alice, "POST", "/models/api/evaluations/evaluation-sets", { name: `s28-set-${suffix}`, modelRid: `ri.models.main.model.s28-${suffix}` });
	expect(set.status).toBe(200);
	const setRid = ((await set.json()) as { rid: string }).rid;
	const run = await call(alice, "POST", `/models/api/evaluations/${setRid}/run`, { modelVersionRids: ["1"] });
	expect(run.status).toBe(200);
	const evaluationRid = ((await run.json()) as { rid: string }).rid;
	expect((await call(alice, "GET", `/models/api/evaluations/${evaluationRid}`)).status).toBe(200);
	expect((await call(bob, "GET", `/models/api/evaluations/${evaluationRid}`)).status).toBe(404);
	expect((await call(bob, "PUT", `/models/api/evaluations/${evaluationRid}/log/metrics`, { metrics: { poisoned: 1 } })).status).toBe(404);
	expect((await call(bob, "POST", `/models/api/evaluations/${setRid}/run`, { modelVersionRids: ["1"] })).status).toBe(404);
});

test("monitor metrics and events do not leak across organizations", async () => {
	const created = await call(alice, "POST", "/object-sentinel/api/registry/v0/monitors", {
		name: `s28-monitor-${suffix}`,
		logic: { type: "event", event: { eventType: { type: "objectSetEvent", objectSetEvent: { objectTypeRid: "type-A" } } } },
		metadata: { branchRid: "test" },
		publishOnCreate: true,
	});
	expect(created.status).toBe(200);
	const rid = ((await created.json()) as { locator: { rid: string } }).locator.rid;
	expect((await call(alice, "GET", `/object-sentinel/api/monitorMetrics/evaluationInformation/${rid}?branchRid=test`)).status).toBe(200);
	const statusOf = async (method: string, path: string, data?: unknown) => (await call(bob, method, path, data)).status;
	expect([403, 404]).toContain(await statusOf("GET", `/object-sentinel/api/monitorMetrics/evaluationInformation/${rid}?branchRid=test`));
	expect([403, 404]).toContain(await statusOf("GET", `/object-sentinel/api/monitorMetrics/telemetrySession/${rid}`));
	expect([403, 404]).toContain(await statusOf("GET", `/object-sentinel/api/registry/v0/monitors/${rid}/events`));
	expect([403, 404]).toContain(await statusOf("POST", "/object-sentinel/api/registry/v0/monitors/update-timeseries-job-events", { monitorRid: rid, events: [{ status: "FAILED" }] }));
	const bulk = await call(bob, "POST", "/object-sentinel/api/registry/v0/monitors/event-summaries", {});
	expect(await bulk.text()).not.toContain(rid);
	const running = await call(bob, "POST", "/object-sentinel/api/monitorMetrics/runningMonitors", {});
	expect(await running.text()).not.toContain(rid);
});

test("monitoring incidents are gated by their monitoring view's organization", async () => {
	const view = await call(alice, "POST", "/data-health/api/monitoring/v2/views", { name: `s28-view-${suffix}` });
	expect(view.status).toBe(200);
	const viewRid = ((await view.json()) as { monitoringViewRid: string }).monitoringViewRid;
	expect(viewRid).toStartWith("ri.data-health.main.monitoring-view.");
	const opened = await call(alice, "POST", `/data-health/api/monitoring/incidents/monitoring-view/${viewRid}/open-incident`, { title: `s28-incident-${suffix}` });
	expect(opened.status).toBe(200);
	const foreignList = await call(bob, "POST", `/data-health/api/monitoring/incidents/monitoring-view/${viewRid}/incidents`, {});
	expect([403, 404]).toContain(foreignList.status);
	const foreignOpen = await call(bob, "POST", `/data-health/api/monitoring/incidents/monitoring-view/${viewRid}/open-incident`, { title: "poisoned" });
	expect([403, 404]).toContain(foreignOpen.status);
});

test("an incident rid cannot be edited or deleted from another organization", async () => {
	const view = await call(alice, "POST", "/data-health/api/monitoring/v2/views", { name: `s28-view2-${suffix}` });
	const viewRid = ((await view.json()) as { monitoringViewRid: string }).monitoringViewRid;
	const opened = await call(alice, "POST", `/data-health/api/monitoring/incidents/monitoring-view/${viewRid}/open-incident`, { title: `s28-incident2-${suffix}` });
	const incidentRid = ((await opened.json()) as { rid: string }).rid;
	expect([403, 404]).toContain((await call(bob, "PUT", `/data-health/api/monitoring/incidents/${incidentRid}`, { title: "poisoned" })).status);
	expect([403, 404]).toContain((await call(bob, "DELETE", `/data-health/api/monitoring/incidents/${incidentRid}`)).status);
	const mine = await call(alice, "PUT", `/data-health/api/monitoring/incidents/${incidentRid}`, { description: "ok" });
	expect(mine.status).toBe(200);
});

test("pinned metric charts of another organization's dataset are refused", async () => {
	const created = await call(alice, "POST", `/foundry-ml/api/metrics/v1/pin/${pinDataset}/charts`, { label: `s28secret-${suffix}` });
	expect(created.status).toBe(200);
	const foreignRead = await call(bob, "GET", `/foundry-ml/api/metrics/v1/pin/${pinDataset}/charts`);
	expect([403, 404]).toContain(foreignRead.status);
	expect([403, 404]).toContain((await call(bob, "PUT", `/foundry-ml/api/metrics/v1/pin/${pinDataset}/charts`, [])).status);
	expect((await call(alice, "GET", `/foundry-ml/api/metrics/v1/pin/${pinDataset}/charts`)).status).toBe(200);
});

test("logged metric sets of another organization's dataset are refused", async () => {
	const tx = `ri.foundry.main.transaction.s28tx${suffix}`;
	const logged = await call(alice, "POST", "/foundry-ml/api/metrics/v1/values", {
		inputDatasetRid: metricInput,
		metricSetDatasetRid: metricSet,
		metricSetTransactionRid: tx,
		model: { type: "submission", submission: { objectiveRid: "o", submissionRid: "s" } },
		values: [{ metric: `s28secret-${suffix}`, metricType: "SCALAR", subsetUuid: "all", value: 1 }],
	});
	expect(logged.status).toBe(200);
	const foreign = await call(bob, "GET", `/foundry-ml/api/metrics/v1/values/dataset/${metricSet}/transaction/${tx}`);
	expect(await foreign.text()).not.toContain("s28secret");
	const foreignQuery = await call(bob, "POST", "/foundry-ml/api/metrics/v1/values/query", { inputDatasetRid: metricInput });
	expect(await foreignQuery.text()).not.toContain("s28secret");
	const own = await call(alice, "POST", "/foundry-ml/api/metrics/v1/values/query", { inputDatasetRid: metricInput });
	expect(await own.text()).toContain("s28secret");
});

test("a model registered through the plain create endpoint is still gated by organization", async () => {
	const created = await call(alice, "POST", "/models/api/model", { name: `s28-model-${suffix}` });
	expect(created.status).toBe(200);
	const rid = ((await created.json()) as { rid: string }).rid;
	expect((await call(alice, "GET", `/models/api/model/${rid}`)).status).toBe(200);
	const foreign = await call(bob, "GET", `/models/api/model/${rid}`);
	expect([403, 404]).toContain(foreign.status);
	const foreignDelete = await call(bob, "DELETE", `/models/api/model/${rid}`);
	expect([403, 404]).toContain(foreignDelete.status);
});

test("model studio configs and versions are gated by organization", async () => {
	const studio = await call(alice, "POST", "/models/api/studio", { name: `s28-studio-${suffix}` });
	expect(studio.status).toBe(200);
	const studioRid = ((await studio.json()) as { modelStudio: { rid: string } }).modelStudio.rid;
	const config = await call(alice, "POST", `/models/api/studio/${studioRid}/config`, { name: `s28secret-${suffix}` });
	expect(config.status).toBe(200);
	const configRid = ((await config.json()) as { config: { rid: string } }).config.rid;
	expect((await call(alice, "GET", `/models/api/studio/${studioRid}/config/${configRid}`)).status).toBe(200);
	const foreignStudio = await call(bob, "GET", `/models/api/studio/${studioRid}`);
	expect([403, 404]).toContain(foreignStudio.status);
	const foreignConfigs = await call(bob, "GET", `/models/api/studio/${studioRid}/configs`);
	expect([403, 404]).toContain(foreignConfigs.status);
	const foreignConfig = await call(bob, "GET", `/models/api/studio/${studioRid}/config/${configRid}`);
	expect([403, 404]).toContain(foreignConfig.status);
});

test("model registrations on another organization's deployment are refused", async () => {
	const container = await call(alice, "POST", "/foundry-container-service/api/containers", { name: `s28-host-${suffix}` });
	expect(container.status).toBe(200);
	const containerRid = ((await container.json()) as { rid: string }).rid;
	const deployed = await call(alice, "POST", "/foundry-container-service/api/containers/agent-deployment", { containerRid });
	expect(deployed.status).toBe(200);
	const rid = ((await deployed.json()) as { deploymentRid: string }).deploymentRid;
	const model = `ri.language-model-service.main.language-model.s28${suffix}`;
	expect((await call(alice, "POST", `/foundry-container-service/api/deployments/${rid}/lms/models/${model}`)).status).toBe(204);
	expect([403, 404]).toContain((await call(bob, "GET", `/foundry-container-service/api/deployments/${rid}/lms/models`)).status);
	expect([403, 404]).toContain((await call(bob, "DELETE", `/foundry-container-service/api/deployments/${rid}/lms/models/${model}`)).status);
	const own = await call(alice, "GET", `/foundry-container-service/api/deployments/${rid}/lms/models`);
	expect(await own.json()).toEqual({ models: [model] });
});
