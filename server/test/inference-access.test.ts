import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { branches, resources, schemas } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.ia-${suffix}`;
const runs = "/inference-run-service";
const listener = "/inference-event-listener";
let alice: CurrentUser;
let bob: CurrentUser;
let admin: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/foundry-inference/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const addDataset = (name: string) => {
	const rid = `ri.foundry.main.dataset.${name}-${suffix}`;
	const at = new Date().toISOString();
	resources.push({ rid, name: `${name}-${suffix}`, type: "dataset", parent: project, createdBy: alice.id, createdAt: at, updatedAt: at });
	branches.push({ id: "master", rid: `${rid}.branch`, datasetRid: rid, parentBranchId: null, createdAt: at });
	schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "a", type: "STRING", nullable: false }] });
	return rid;
};

const matchers = [[{ matcherType: "INCLUDE", resourceMatcher: { type: "compassMatcher", compassMatcher: { resourceRid: project, datasetBranches: [] } } }]];
const start = async (scopeRid = project) =>
	(await call(alice, "POST", "/dispatch-v2/runInferrerV8", {
		scopeRid,
		triggerQuery: {
			triggerQueryLogic: { type: "scanAllResourcesInFilter", scanAllResourcesInFilter: { branchToScan: "master", resourceFilter: { includedResourceTypes: [], resourceLogicalMatchers: matchers } } },
			matchConditionRids: [],
			inferenceActionRids: [],
			scanParameters: {},
		},
	})).body.triggerQueryRid as string;

const progressOf = async (triggerQueryRid: string) =>
	(await call(alice, "POST", `${runs}/getTriggerQueryProgresses`, { triggerQueryRids: [triggerQueryRid] })).body.triggerQueryProgresses[0]?.triggerQueryProgress;

const finished = async (triggerQueryRid: string) => {
	for (let attempt = 0; attempt < 600; attempt++) {
		if ((await progressOf(triggerQueryRid))?.completionTimestampMillis) return;
		await Bun.sleep(20);
	}
	throw new Error("scan did not finish");
};

beforeAll(async () => {
	await loadServices();
	const [a, b] = await Promise.all(["ia-alice", "ia-bob"].map((name) => createUser({ username: `${name}-${suffix}` })));
	alice = { id: a.id, username: a.username, displayName: "alice", email: "", isAdmin: false };
	bob = { id: b.id, username: b.username, displayName: "bob", email: "", isAdmin: false };
	admin = { ...alice, id: `admin-${suffix}`, username: "root", isAdmin: true };
	const at = new Date().toISOString();
	resources.push({ rid: project, name: `ia-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: at, updatedAt: at });
});

test("a scan policy can only be deleted by its creator or an admin", async () => {
	const scope = { scopingEntityRid: `ri.multipass..organization.${suffix}`, configScopeType: "ORGANIZATION_SCOPED" };
	const make = async () => (await call(alice, "POST", `${listener}/autoInferenceConfig`, { configScope: scope, configName: "policy", eventTypes: [] })).body as string;
	const listed = async () => (await call(alice, "POST", `${listener}/autoInferenceConfigsByScope`, scope)).body.map((item: { configRid: string }) => item.configRid);
	const [first, second] = [await make(), await make()];
	expect((await call(bob, "DELETE", `${listener}/autoInferenceConfig?autoInferenceConfigRid=${first}`)).status).toBe(403);
	expect((await call(bob, "DELETE", `${listener}/deleteAutoInferenceConfigsForScope`, { scope })).status).toBe(403);
	expect((await call(bob, "PUT", `${listener}/autoInferenceConfig`, { configRid: first, configScope: scope, configName: "taken" })).status).toBe(403);
	expect(await listed()).toEqual([first, second]);
	expect((await call(alice, "DELETE", `${listener}/autoInferenceConfig?autoInferenceConfigRid=${first}`)).status).toBe(200);
	expect(await listed()).toEqual([second]);
	expect((await call(admin, "DELETE", `${listener}/deleteAutoInferenceConfigsForScope`, { scope })).status).toBe(200);
	expect(await listed()).toEqual([]);
	expect((await call(alice, "DELETE", `${listener}/autoInferenceConfig?autoInferenceConfigRid=${first}`)).status).toBe(404);
});

test("cancelling one dataset scan leaves the rest of the run alone, and strangers cannot cancel", async () => {
	for (let index = 0; index < 12; index++) addDataset(`ia-${index}`);
	const trigger = await start(`ri.multipass..organization.${suffix}`);
	const all = async () =>
		(await call(alice, "POST", `${runs}/getDatasetScanRecords`, {})).body.datasetScanRecords.filter((item: { triggerQueryRid: string }) => item.triggerQueryRid === trigger) as { datasetScanFsmId: string; status: string }[];
	let records = await all();
	for (let attempt = 0; attempt < 200 && !records.length; attempt++) records = await all();
	const target = records.at(-1);
	expect(target?.status).toBe("QUEUED");
	const selector = { type: "datasetScanFsmId", datasetScanFsmId: target?.datasetScanFsmId };
	expect((await call(bob, "POST", `${runs}/canCancelInferenceScans`, { cancellationSelectors: [selector] })).body.cancelPossible).toEqual([]);
	expect((await call(bob, "POST", `${runs}/cancelInferenceScans`, { cancellationSelector: selector })).status).toBe(403);
	expect((await call(alice, "POST", `${runs}/canCancelInferenceScans`, { cancellationSelectors: [selector] })).body.cancelPossible).toEqual([selector]);
	expect((await call(alice, "POST", `${runs}/cancelInferenceScans`, { cancellationSelector: selector })).body.cancelRequested).toEqual([selector]);
	await finished(trigger);
	expect((await progressOf(trigger)).cancellingUserId).toBeUndefined();
	const after = await all();
	expect(after.filter((item) => item.status === "CANCELLED").map((item) => item.datasetScanFsmId)).toEqual([target?.datasetScanFsmId as string]);
	expect((await call(alice, "POST", `${runs}/canCancelInferenceScans`, { cancellationSelectors: [selector] })).body.cancelPossible).toEqual([]);
});

test("scan reads show a scan only to its creator, readers of its scope and admins", async () => {
	const column = `secret_${suffix}`;
	const datasetRid = addDataset("ia-read");
	const schema = schemas.find((item) => item.datasetRid === datasetRid);
	if (schema) schema.fields = [{ name: column, type: "STRING", nullable: false }];
	const trigger = await start(`ri.multipass..organization.${suffix}`);
	await finished(trigger);
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	const read = async (user: CurrentUser) => {
		const queue = { type: "triggerQuery", triggerQuery: trigger };
		const post = async (path: string, data: unknown) => (await call(user, "POST", `${runs}/${path}`, data)).body;
		const queries = (await post("getTriggerQueries", { maxPageSize: 1000 })).triggerQueries;
		const records = (await post("getDatasetScanRecords", {})).datasetScanRecords;
		const history = (await post("getScanHistory", {})).records;
		const statistics = (await post("getScanQueueStatistics", { scanQueueIds: [queue] })).scanQueueStatistics[0].scanQueueStatistics;
		return {
			listed: queries.some((item: { triggerQueryRid: string }) => item.triggerQueryRid === trigger),
			progress: (await post("getTriggerQueryProgresses", { triggerQueryRids: [trigger] })).triggerQueryProgresses.length,
			counted: Object.values(statistics as Record<string, number>).some((value) => value > 0),
			records: records.some((item: { datasetRid: string }) => item.datasetRid === datasetRid),
			history: history.some((item: { datasetRid: string }) => item.datasetRid === datasetRid),
		};
	};
	const everything = { listed: true, progress: 1, counted: true, records: true, history: true };
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		expect(await read(bob)).toEqual({ listed: false, progress: 0, counted: false, records: false, history: false });
		expect(await read(alice)).toEqual(everything);
		expect(await read(fallbackUser)).toEqual(everything);
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	}
	const scoped = await start(project);
	await finished(scoped);
	const listed = async (user: CurrentUser) =>
		(await call(user, "POST", `${runs}/getTriggerQueryProgresses`, { triggerQueryRids: [scoped] })).body.triggerQueryProgresses.length;
	expect(await listed(bob)).toBe(1);
});

test("post scan action progress is hidden from users who cannot read the scan", async () => {
	const scopeRid = `ri.multipass..organization.${suffix}`;
	const scope = { scopingEntityRid: scopeRid, configScopeType: "ORGANIZATION_SCOPED" };
	const condition = await call(alice, "POST", "/match-condition/putMatchConditionForScope", {
		scope,
		matchConditionRequest: { type: "regexMatchCondition", regexMatchCondition: { matchConditionName: "any", columnNameRegex: ".*" } },
	});
	const action = await call(alice, "POST", "/inference-action/putInferenceActionForScope", {
		scope,
		inferenceActionRequest: { type: "applyMarkingsAction", applyMarkingsAction: { inferenceActionName: "mark", markingIds: [] } },
	});
	const started = await call(alice, "POST", "/dispatch-v2/runInferrerV8", {
		scopeRid,
		triggerQuery: {
			triggerQueryLogic: { type: "scanAllResourcesInFilter", scanAllResourcesInFilter: { branchToScan: "master", resourceFilter: { includedResourceTypes: [], resourceLogicalMatchers: matchers } } },
			matchConditionRids: [condition.body.matchConditionRid],
			inferenceActionRids: [],
			scanParameters: {},
		},
	});
	const trigger = started.body.triggerQueryRid as string;
	await finished(trigger);
	const queue = { type: "triggerQuery", triggerQuery: trigger };
	const ran = await call(alice, "POST", `${runs}/runPostScanAction`, { runPostScanActionsSelector: queue, actionsToReverse: [], actionsToPerform: [action.body.inferenceActionRid] });
	const [record] = ran.body.postScanActionProgress;
	const progress = async (user: CurrentUser) => [
		(await call(user, "POST", `${runs}/getPostScanActionProgress`, { postScanActionRecordIds: [record.id] })).body.postScanActionProgress.length,
		(await call(user, "POST", `${runs}/getPostScanActionProgressesByScanQueueId`, { scanQueueIds: [queue] })).body.postScanActionProgresses[0].postScanActionProgress.length,
	];
	expect(await progress(bob)).toEqual([0, 0]);
	expect(await progress(alice)).toEqual([1, 1]);
});

const graphql = async (user: CurrentUser, rid: string) => {
	const url = new URL("http://localhost/graphql-gateway/api/graphql");
	const query = "query Scan($rid: ID!) { inferenceScan(rid: $rid) { __typename rid summary { queued } records { __typename values { __typename resource { __typename rid } columnNameMatches { __typename columnName } } } } }";
	const response = await userContext.run(user, () =>
		dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, variables: { rid } }) }), url, url.pathname),
	);
	const text = (await response?.text()) ?? "";
	return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)).data.inferenceScan;
};

test("graphql returns a scan and its records only to users who can read it", async () => {
	const scopeRid = `ri.multipass..organization.${suffix}`;
	const datasetRid = addDataset("ia-graphql");
	const trigger = await start(scopeRid);
	await finished(trigger);
	const config = (await call(alice, "POST", `${listener}/autoInferenceConfig`, { configScope: { scopingEntityRid: scopeRid, configScopeType: "ORGANIZATION_SCOPED" }, configName: "recurring", eventTypes: [] })).body as string;
	for (const rid of [trigger, config]) {
		expect(await graphql(bob, rid)).toBeNull();
		expect((await graphql(alice, rid)).rid).toBe(rid);
		expect((await graphql(fallbackUser, rid)).rid).toBe(rid);
	}
	const rids = async (user: CurrentUser) => (await graphql(user, trigger)).records.values.map((item: { resource: { rid: string } }) => item.resource.rid);
	expect(await rids(alice)).toContain(datasetRid);
	const dataset = resources.find((item) => item.rid === datasetRid);
	if (dataset) dataset.markings = [`ri.multipass.main.marking.ia-${suffix}`];
	expect(await rids(alice)).not.toContain(datasetRid);
	if (dataset) dataset.markings = [];
});

test("a stranger cannot rescan or act on an organization scoped scan", async () => {
	const scopeRid = `ri.multipass..organization.${suffix}`;
	const datasetRid = addDataset("ia-actions");
	const trigger = await start(scopeRid);
	await finished(trigger);
	const scans = async () =>
		(await call(alice, "POST", `${runs}/getDatasetScanRecords`, {})).body.datasetScanRecords.filter((item: { datasetRid: string }) => item.datasetRid === datasetRid) as { datasetScanFsmId: string }[];
	const [{ datasetScanFsmId }] = await scans();
	const action = await call(alice, "POST", "/inference-action/putInferenceActionForScope", {
		scope: { scopingEntityRid: scopeRid, configScopeType: "ORGANIZATION_SCOPED" },
		inferenceActionRequest: { type: "applyMarkingsAction", applyMarkingsAction: { inferenceActionName: "mark", markingIds: [] } },
	});
	const rescan = { reScanResourceSelector: { byDatasetScanRecordId: datasetScanFsmId } };
	const actionsToPerform = [action.body.inferenceActionRid];
	for (const selector of [{ type: "triggerQuery", triggerQuery: trigger }, { type: "datasetScanFsmId", datasetScanFsmId }]) {
		const run = { runPostScanActionsSelector: selector, actionsToReverse: [], actionsToPerform };
		expect((await call(bob, "POST", `${runs}/runPostScanAction`, run)).status).toBe(403);
		expect((await call(alice, "POST", `${runs}/runPostScanAction`, run)).status).toBe(200);
	}
	expect((await call(bob, "POST", `${runs}/reScanResource`, rescan)).status).toBe(403);
	expect(await scans()).toHaveLength(1);
	for (const user of [alice, fallbackUser]) expect((await call(user, "POST", `${runs}/reScanResource`, rescan)).status).toBe(200);
	for (let attempt = 0; attempt < 200 && (await scans()).length < 3; attempt++) await Bun.sleep(20);
	expect(await scans()).toHaveLength(3);
});
