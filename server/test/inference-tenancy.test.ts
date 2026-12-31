import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { setDependencies } from "../lib/dependency-graph";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.inf-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.inf-a-${suffix}`;
const projectB = `ri.compass.main.folder.inf-b-${suffix}`;
const datasetB = `ri.foundry.main.dataset.inf-b-${suffix}`;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, path: string, data: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method: method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(data),
	});
	const response = await userContext.run(user, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: await response.text() };
};

const addDataset = (rid: string, project: string, owner: string) => {
	const at = new Date().toISOString();
	resources.push({
		rid: project,
		name: project.split(".").pop() as string,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: owner,
		createdAt: at,
		updatedAt: at,
	});
	resources.push({
		rid,
		name: rid.split(".").pop() as string,
		type: "dataset",
		parent: project,
		createdBy: owner,
		createdAt: at,
		updatedAt: at,
	});
	branches.push({
		id: "master",
		rid: `${rid}.branch`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: at,
	});
};

const base = "/foundry-inference/api/inference-run-service";

const awaitCompletion = async (user: CurrentUser, triggerQueryRid: string) => {
	for (let attempt = 0; attempt < 600; attempt++) {
		const progress = await call(user, "POST", `${base}/getTriggerQueryProgresses`, { triggerQueryRids: [triggerQueryRid] });
		if (JSON.parse(progress.body).triggerQueryProgresses?.[0]?.triggerQueryProgress?.completionTimestampMillis) return;
		await Bun.sleep(50);
	}
	throw new Error(`scan ${triggerQueryRid} did not complete`);
};

beforeAll(async () => {
	await loadServices();
	const a = await createUser({ username: `inf-alice-${suffix}` });
	const b = await createUser({ username: `inf-bob-${suffix}` });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`inf-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`inf-org-b-${suffix}`).rid, [b.id]);
	addDataset(datasetA, projectA, a.id);
	addDataset(datasetB, projectB, b.id);
});

test("scan listings do not show other organizations' scans", async () => {
	const matcher = [[{ matcherType: "INCLUDE", resourceMatcher: { type: "compassMatcher", compassMatcher: { resourceRid: projectA, datasetBranches: [] } } }]];
	const started = await call(alice, "POST", "/foundry-inference/api/dispatch-v2/runInferrerV8", {
		scopeRid: projectA,
		triggerQuery: {
			triggerQueryLogic: { type: "scanAllResourcesInFilter", scanAllResourcesInFilter: { branchToScan: "master", resourceFilter: { includedResourceTypes: [], resourceLogicalMatchers: matcher } } },
			matchConditionRids: [],
			inferenceActionRids: [],
			scanParameters: {},
		},
	});
	expect(started.status).toBe(200);
	const triggerRid = JSON.parse(started.body).triggerQueryRid;
	await Bun.sleep(300);
	const own = await call(alice, "POST", `${base}/getTriggerQueries`, {});
	expect(own.body).toContain(triggerRid);
	const queries = await call(bob, "POST", `${base}/getTriggerQueries`, {});
	expect(queries.body).not.toContain(triggerRid);
	expect(queries.body).not.toContain(projectA);
	const history = await call(bob, "POST", `${base}/getScanHistory`, {});
	expect(history.body).not.toContain(datasetA);
	const records = await call(bob, "POST", `${base}/getDatasetScanRecords`, {});
	expect(records.body).not.toContain(datasetA);
	const progress = await call(bob, "POST", `${base}/getTriggerQueryProgresses`, { triggerQueryRids: [triggerRid] });
	expect(progress.body).not.toContain("triggerQueryProgress");
	const stats = await call(bob, "POST", `${base}/getScanQueueStatistics`, { scanQueueIds: [{ type: "triggerQuery", triggerQuery: triggerRid }] });
	expect(stats.body).not.toContain('"numberOfFinishedScansWithoutMatches":1');
	const cancel = await call(bob, "POST", `${base}/cancelInferenceScans`, { cancellationSelector: { type: "triggerQuery", triggerQuery: triggerRid } });
	expect(cancel.body).not.toContain("cancelRequested");
});

test("a scan rooted at a shared folder does not read or mark other organizations' datasets", async () => {
	const column = `ssn_${suffix.replace(/-/g, "")}`;
	const at = new Date().toISOString();
	const content = `${column}\n123-45-6789\n`;
	const txn = `ri.foundry-catalog.main.transaction.inf-${suffix}`;
	transactions.push({ rid: txn, datasetRid: datasetA, branchId: "master", type: "SNAPSHOT", status: "COMMITTED", startedAt: at, closedAt: at });
	files.push({ datasetRid: datasetA, transactionRid: txn, path: "data.csv", content, sizeBytes: content.length });
	schemas.push({ datasetRid: datasetA, branchId: "master", fields: [{ name: column, type: "STRING", nullable: false }] });
	const condition = await call(bob, "POST", "/foundry-inference/api/match-condition/putMatchConditionForScope", {
		scope: { scopingEntityRid: "ri.compass.main.folder.0", configScopeType: "NAMESPACE_SCOPED" },
		matchConditionRequest: { type: "regexMatchCondition", regexMatchCondition: { matchConditionName: "ssn", columnNameRegex: column } },
	});
	const matchConditionRid = JSON.parse(condition.body).matchConditionRid;
	const matcher = [[{ matcherType: "INCLUDE", resourceMatcher: { type: "compassMatcher", compassMatcher: { resourceRid: "ri.compass.main.folder.0", datasetBranches: [] } } }]];
	const started = await call(bob, "POST", "/foundry-inference/api/dispatch-v2/runInferrerV8", {
		scopeRid: "ri.compass.main.folder.0",
		triggerQuery: {
			triggerQueryLogic: { type: "scanAllResourcesInFilter", scanAllResourcesInFilter: { branchToScan: "master", resourceFilter: { includedResourceTypes: [], resourceLogicalMatchers: matcher } } },
			matchConditionRids: [matchConditionRid],
			inferenceActionRids: [],
			scanParameters: {},
		},
	});
	expect(started.status).toBe(200);
	await awaitCompletion(bob, JSON.parse(started.body).triggerQueryRid);
	const count = await call(bob, "POST", "/foundry-inference/api/dispatch-v2/countNumDatasetsToScan", { resourceFilter: { resourceLogicalMatchers: matcher } });
	const records = await call(bob, "POST", `${base}/getDatasetScanRecords`, {});
	expect(records.body).not.toContain(datasetA);
	expect(records.body).not.toContain(column);
	expect(count.body).not.toContain(datasetA);
	const history = await call(alice, "POST", `${base}/getScanHistory`, { datasetRid: datasetA });
	expect(history.body).not.toContain(matchConditionRid);
});

test("a scan skips and never marks datasets the triggering user cannot access", async () => {
	const applied = await call(bob, "POST", "/foundry-inference/api/inference-action/putInferenceActionForScope", {
		scope: { scopingEntityRid: "ri.compass.main.folder.0", configScopeType: "NAMESPACE_SCOPED" },
		inferenceActionRequest: { type: "applyMarkingsAction", applyMarkingsAction: { inferenceActionName: "mark-it", markingIds: [`ri.multipass.main.marking.inf-${suffix}`] } },
	});
	const inferenceActionRid = JSON.parse(applied.body).inferenceActionRid;
	const condition = await call(bob, "POST", "/foundry-inference/api/match-condition/putMatchConditionForScope", {
		scope: { scopingEntityRid: "ri.compass.main.folder.0", configScopeType: "NAMESPACE_SCOPED" },
		matchConditionRequest: { type: "regexMatchCondition", regexMatchCondition: { matchConditionName: "any", columnNameRegex: ".*" } },
	});
	const matchConditionRid = JSON.parse(condition.body).matchConditionRid;
	const matcher = [[{ matcherType: "INCLUDE", resourceMatcher: { type: "compassMatcher", compassMatcher: { resourceRid: "ri.compass.main.folder.0", datasetBranches: [] } } }]];
	const started = await call(bob, "POST", "/foundry-inference/api/dispatch-v2/runInferrerV8", {
		scopeRid: "ri.compass.main.folder.0",
		triggerQuery: {
			triggerQueryLogic: { type: "scanAllResourcesInFilter", scanAllResourcesInFilter: { branchToScan: "master", resourceFilter: { includedResourceTypes: [], resourceLogicalMatchers: matcher } } },
			matchConditionRids: [matchConditionRid],
			inferenceActionRids: [inferenceActionRid],
			scanParameters: {},
		},
	});
	expect(started.status).toBe(200);
	const triggerRid = JSON.parse(started.body).triggerQueryRid;
	await awaitCompletion(bob, triggerRid);
	expect(resources.find((item) => item.rid === datasetA)?.markings ?? []).not.toContain(`ri.multipass.main.marking.inf-${suffix}`);
	const stats = await call(bob, "POST", `${base}/getScanQueueStatistics`, { scanQueueIds: [{ type: "triggerQuery", triggerQuery: triggerRid }] });
	const counts = JSON.parse(stats.body).scanQueueStatistics[0].scanQueueStatistics;
	expect(counts.numberOfSkippedScansWithoutPermission).toBeGreaterThan(0);
	const seen = await call(alice, "POST", `${base}/getScanHistory`, {
		datasetRid: datasetA,
	});
	expect(seen.body).not.toContain("SUCCEEDED_WITH_MATCHES");
});
