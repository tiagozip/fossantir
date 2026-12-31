import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { monitoringViewGraphql } from "../services/data-health";
import { listNotifications } from "../services/notifications";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.amv-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;

const person = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `amv-${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
};

const add = (rid: string, type: Resource["type"], parent: string, createdBy: string) => {
	const time = new Date().toISOString();
	const resource: Resource = { rid, name: rid.split(".").pop() as string, type, parent, createdBy, createdAt: time, updatedAt: time };
	resources.push(resource);
	return resource;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await person("owner");
	viewer = await person("viewer");
	outsider = await person("outsider");
	add(project, "compass-project", "ri.compass.main.folder.0", owner.id);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	delete state.roleGrants[project];
	for (let index = resources.length - 1; index >= 0; index--) if (resources[index].rid === project || resources[index].parent === project) resources.splice(index, 1);
});

const api = "/data-health/api/monitoring/v2";
const ruleRequest = (target: string, name: string) => ({
	monitorName: name,
	templateRid: "ri.data-health.main.monitor-template.dataset-row-count",
	templateVersion: 1,
	targetType: "DATASET",
	scope: { include: { type: "base", base: { type: "singleTargetScope", singleTargetScope: { target: { rid: target } } } } },
	condition: { type: "condition", condition: { thresholds: { HIGH: { double: 1e9, type: "double" } }, comparator: "LESS_THAN", unit: { baseUnit: "NONE" } } },
});

const ok = async (response: Response) => {
	expect(response.status).toBe(200);
	return response.json();
};

const createView = async (name: string) => {
	const { monitoringViewRid } = await ok(await call(owner, "POST", `${api}/views`, { name, parentFolderRid: project }));
	const resource = resources.find((entry) => entry.rid === monitoringViewRid) as Resource;
	resource.parent = project;
	return monitoringViewRid as string;
};

const received = (user: CurrentUser, view: string) =>
	userContext.run(user, () => listNotifications().filter((item) => item.notification.safeArguments.monitoringViewRid === view).length);

test("each subscriber of a monitoring view is notified and unsubscribing only affects the caller", async () => {
	const dataset = `ri.foundry.main.dataset.amv-${suffix}`;
	add(dataset, "dataset", project, owner.id);
	const time = new Date().toISOString();
	const transactionRid = `ri.foundry-catalog.main.transaction.amv-${suffix}`;
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.amv-${suffix}`, datasetRid: dataset, parentBranchId: null, createdAt: time });
	transactions.push({ rid: transactionRid, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: time, closedAt: time });
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid, sizeBytes: 5, content: "id\n1\n" });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: true }] });
	const view = await createView("Subscribers");
	const toggle = (user: CurrentUser, severity: string, action: string) =>
		call(user, "POST", `${api}/monitoring-view/${view}/severities/${severity}/actions/${action}`);
	const editor = await person("editor");
	state.roleGrants[project].push({ role: "compass:edit", principal: { type: "USER", id: editor.id } });
	await ok(await toggle(editor, "HIGH", "subscribe"));
	const { monitorRules: [rule] } = await ok(await call(owner, "PUT", `${api}/monitoring-view/${view}/rules`, { requests: [ruleRequest(dataset, "First")] }));
	const first = received(editor, view);
	expect(first).toBeGreaterThan(0);
	expect(received(owner, view)).toBe(0);
	await ok(await toggle(owner, "HIGH", "subscribe"));
	await ok(await toggle(owner, "HIGH", "unsubscribe"));
	await ok(await toggle(owner, "MEDIUM", "subscribe"));
	await ok(await call(owner, "POST", `${api}/monitoring-view/${view}/rules/${rule.rid}`, { monitorName: "Again" }));
	expect(received(editor, view)).toBeGreaterThan(first);
	expect(received(owner, view)).toBe(0);
	expect((await toggle(outsider, "HIGH", "subscribe")).status).toBe(403);
});

test("rules and event receivers of a monitoring view stay with people who can open it", async () => {
	const dataset = `ri.foundry.main.dataset.amv-rules-${suffix}`;
	add(dataset, "dataset", project, owner.id);
	const view = await createView("Private");
	const { monitorRules: [rule] } = await ok(await call(owner, "PUT", `${api}/monitoring-view/${view}/rules`, { requests: [ruleRequest(dataset, `secret-rule-${suffix}`)] }));
	const eventReceiver = { rid: `ri.apollo.main.receiver.${crypto.randomUUID()}`, name: `secret-receiver-${suffix}` };
	await ok(await call(owner, "POST", `${api}/monitoring-view/${view}/severities/HIGH/actions/add?triggerUpToAndIncluding=true`, { eventReceiver }));
	const batch = (user: CurrentUser, monitorRuleRids: string[]) => call(user, "POST", `${api}/monitoring/rules/batch`, { monitorRuleRids });
	const receivers = (user: CurrentUser) => call(user, "GET", `${api}/monitoring-view/apollo-event-receivers`);
	for (const user of [owner, viewer]) {
		expect((await ok(await batch(user, [rule.rid]))).monitorRules[rule.rid]).toMatchObject({ name: `secret-rule-${suffix}` });
		expect((await ok(await receivers(user))).eventReceivers).toContainEqual(eventReceiver);
	}
	expect((await ok(await batch(outsider, [rule.rid]))).monitorRules).toEqual({});
	expect(await (await receivers(outsider)).text()).not.toContain(eventReceiver.name);
	expect((await ok(await batch(owner, []))).monitorRules).toEqual({});
});

test("rules found by their target leave out views the caller cannot open", async () => {
	const shared = `ri.compass.main.folder.amv-shared-${suffix}`;
	add(shared, "compass-project", "ri.compass.main.folder.0", owner.id);
	state.roleGrants[shared] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: outsider.id } },
	];
	const dataset = `ri.foundry.main.dataset.amv-shared-${suffix}`;
	add(dataset, "dataset", shared, owner.id);
	const view = await createView("Hidden from the dataset reader");
	await ok(await call(owner, "PUT", `${api}/monitoring-view/${view}/rules`, { requests: [ruleRequest(dataset, `hidden-rule-${suffix}`)] }));
	const byTarget = async (user: CurrentUser) => (await ok(await call(user, "POST", `${api}/targets/rules/v2`, { targetRids: [dataset] }))).monitorRules[dataset];
	expect((await byTarget(owner)).map((rule: { monitorName: string }) => rule.monitorName)).toEqual([`hidden-rule-${suffix}`]);
	expect(await byTarget(outsider)).toEqual([]);
	delete state.roleGrants[shared];
	resources.splice(resources.findIndex((entry) => entry.rid === shared), 1);
	resources.splice(resources.findIndex((entry) => entry.rid === dataset), 1);
});

test("a new view keeps its notification setting and an edited rule says who changed it", async () => {
	const dataset = `ri.foundry.main.dataset.amv-edit-${suffix}`;
	add(dataset, "dataset", project, owner.id);
	const { monitoringViewRid: view } = await ok(await call(owner, "POST", `${api}/views`, { name: "Notifies", description: "", parentFolderRid: project, checks: [], enableExternalNotificationsForLegacyHealthChecks: true }));
	expect(monitoringViewGraphql(view).enableExternalNotificationsForLegacyHealthChecks).toBe(true);
	const { monitorRules: [rule] } = await ok(await call(owner, "PUT", `${api}/monitoring-view/${view}/rules`, { requests: [ruleRequest(dataset, "Before")] }));
	expect(rule.updateAttribution).toEqual(rule.creationAttribution);
	const editor = await person("rule-editor");
	state.roleGrants[project].push({ role: "compass:edit", principal: { type: "USER", id: editor.id } });
	await Bun.sleep(5);
	await ok(await call(editor, "POST", `${api}/monitoring-view/${view}/rules/${rule.rid}`, { ...rule, monitorName: "After" }));
	const { monitorRules: [edited] } = await ok(await call(owner, "GET", `${api}/monitoring-view/${view}/rules`));
	expect(edited).toMatchObject({ monitorName: "After", creationAttribution: rule.creationAttribution, updateAttribution: { userId: editor.id } });
	expect(edited.updateAttribution.lastUpdated > rule.creationAttribution.lastUpdated).toBe(true);
});
