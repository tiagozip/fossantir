import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state as compassState } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.infrun-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.infrun-a-${suffix}`;
const projectB = `ri.compass.main.folder.infrun-b-${suffix}`;
const datasetB = `ri.foundry.main.dataset.infrun-b-${suffix}`;
let alice: CurrentUser;
let bob: CurrentUser;
let viewer: CurrentUser;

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
	const a = await createUser({ username: `infrun-alice-${suffix}` });
	const b = await createUser({ username: `infrun-bob-${suffix}` });
	alice = as(a);
	const v = await createUser({ username: `infrun-viewer-${suffix}` });
	bob = as(b);
	viewer = as(v);
	setOrganizationMembers(createOrganization(`infrun-org-a-${suffix}`).rid, [a.id, v.id]);
	setOrganizationMembers(createOrganization(`infrun-org-b-${suffix}`).rid, [b.id]);
	addDataset(datasetA, projectA, a.id);
	addDataset(datasetB, projectB, b.id);
});


test("rescans, post scan actions and output registration are refused outside the scan's scope", async () => {
	const scope = { scopingEntityRid: projectA, configScopeType: "NAMESPACE_SCOPED" };
	const at = new Date().toISOString();
	const transactionRid = `ri.foundry-catalog.main.transaction.infrun-${suffix}`;
	const content = "ssn\n1\n";
	transactions.push({ rid: transactionRid, datasetRid: datasetA, branchId: "master", type: "SNAPSHOT", status: "COMMITTED", startedAt: at, closedAt: at });
	files.push({ datasetRid: datasetA, transactionRid, path: "data.csv", content, sizeBytes: content.length });
	schemas.push({ datasetRid: datasetA, branchId: "master", fields: [{ name: "ssn", type: "STRING", nullable: false }] });
	const action = await call(alice, "POST", "/foundry-inference/api/inference-action/putInferenceActionForScope", {
		scope,
		inferenceActionRequest: { type: "applyMarkingsAction", applyMarkingsAction: { inferenceActionName: "mark", markingIds: [] } },
	});
	const condition = await call(alice, "POST", "/foundry-inference/api/match-condition/putMatchConditionForScope", {
		scope,
		matchConditionRequest: { type: "regexMatchCondition", regexMatchCondition: { matchConditionName: "any", columnNameRegex: ".*" } },
	});
	const matcher = [[{ matcherType: "INCLUDE", resourceMatcher: { type: "compassMatcher", compassMatcher: { resourceRid: projectA, datasetBranches: [] } } }]];
	const started = await call(alice, "POST", "/foundry-inference/api/dispatch-v2/runInferrerV8", {
		scopeRid: projectA,
		triggerQuery: {
			triggerQueryLogic: { type: "scanAllResourcesInFilter", scanAllResourcesInFilter: { branchToScan: "master", resourceFilter: { includedResourceTypes: [], resourceLogicalMatchers: matcher } } },
			matchConditionRids: [JSON.parse(condition.body).matchConditionRid],
			inferenceActionRids: [],
			scanParameters: {},
		},
	});
	const triggerRid = JSON.parse(started.body).triggerQueryRid;
	await awaitCompletion(alice, triggerRid);
	const scans = async (): Promise<{ datasetScanFsmId: string }[]> =>
		JSON.parse((await call(alice, "POST", `${base}/getScanHistory`, { datasetRid: datasetA })).body).records;
	const [scan] = await scans();
	const bySelector = {
		runPostScanActionsSelector: { type: "datasetScanFsmId", datasetScanFsmId: scan.datasetScanFsmId },
		actionsToReverse: [],
		actionsToPerform: [JSON.parse(action.body).inferenceActionRid],
		datasetScanFsmIds: [],
	};
	const rescan = { reScanResourceSelector: { byDatasetScanRecordId: scan.datasetScanFsmId } };
	const ran = await call(alice, "POST", `${base}/runPostScanAction`, bySelector);
	expect(ran.status).toBe(200);
	const [record] = JSON.parse(ran.body).postScanActionProgress;
	const register = (outputRid: string) => `${base}/registerOutputProcessingStart?runRid=${record.id}&outputRid=${outputRid}`;
	const outputOf = async () => {
		const progress = await call(alice, "POST", `${base}/getPostScanActionProgress`, { postScanActionRecordIds: [record.id] });
		return JSON.parse(progress.body).postScanActionProgress[0]?.outputRid;
	};
	expect((await call(alice, "POST", register(datasetA), {})).status).toBe(200);
	expect(await outputOf()).toBe(datasetA);

	expect([403, 404]).toContain((await call(bob, "POST", register(datasetB), {})).status);
	expect([403, 404]).toContain((await call(bob, "POST", `${base}/runPostScanAction`, bySelector)).status);
	expect([403, 404]).toContain((await call(bob, "POST", `${base}/reScanResource`, rescan)).status);
	await Bun.sleep(500);
	expect(await outputOf()).toBe(datasetA);
	expect(await scans()).toHaveLength(1);

	expect((await call(alice, "POST", `${base}/reScanResource`, rescan)).status).toBe(200);
	for (let attempt = 0; attempt < 200 && (await scans()).length < 2; attempt++) await Bun.sleep(50);
	expect(await scans()).toHaveLength(2);

	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	compassState.roleGrants[projectA] = [
		{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	try {
		expect((await call(viewer, "POST", `${base}/reScanResource`, rescan)).status).toBe(200);
		expect((await call(viewer, "POST", register(datasetA), {})).status).toBe(403);
		expect((await call(alice, "POST", register(datasetA), {})).status).toBe(200);
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	}
}, 100_000);
