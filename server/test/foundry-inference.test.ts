import { afterAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import { byRid, me, resources } from "../lib/store";
import { startFakeProvider } from "./llm-fake-provider";

await migrate();
const { default: inference, inferenceScanData, inferenceScanView } = await import(
	"../services/foundry-inference"
);

const home = "ri.compass.main.folder.home";
const scope = { scopingEntityRid: home, configScopeType: "NAMESPACE_SCOPED" };
const flights = "ri.foundry.main.dataset.flights";

const call = async (
	method: string,
	path: string,
	payload: unknown = {},
	query = "",
) => {
	const url = new URL(`http://localhost/foundry-inference/api${path}${query}`);
	const response = await inference.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const result = async (
	method: string,
	path: string,
	payload: unknown = {},
	query = "",
) => (await call(method, path, payload, query)).json() as Promise<any>;

const folderMatcher = (resourceRid: string, matcherType = "INCLUDE") => [
	{
		matcherType,
		resourceMatcher: {
			type: "compassMatcher",
			compassMatcher: { resourceRid, datasetBranches: [] },
		},
	},
];

test("match conditions and actions round trip with scope, update and delete", async () => {
	const { matchConditionRid } = await result(
		"POST",
		"/match-condition/putMatchConditionForScope",
		{
			scope,
			matchConditionRequest: {
				type: "regexMatchCondition",
				regexMatchCondition: {
					matchConditionName: "origin codes",
					description: "three letter codes",
					columnNameRegex: "^origin$",
					piiRegex: "^[A-Z]{3}$",
					piiContentThresholdPercentage: 50,
					piiType: "code",
					satisfyAllChecksFlag: true,
				},
			},
		},
	);
	const fetched = await result("POST", "/match-condition/getMatchConditions", {
		matchConditionRids: [matchConditionRid],
	});
	const all = await result("GET", "/match-condition/getAllMatchConditions");
	expect(all.matchConditions.some((entry: any) => entry.regexMatchCondition?.matchConditionRid === matchConditionRid)).toBe(true);
	expect(fetched.matchConditions[0].regexMatchCondition).toMatchObject({
		matchConditionRid,
		metadata: {
			inferenceResourceName: "origin codes",
			description: "three letter codes",
		},
	});
	const scoped = await result(
		"POST",
		"/match-condition/getMatchConditionsForScope",
		{ scope },
	);
	expect(
		scoped.matchConditions.map(
			(c: any) => c.regexMatchCondition.matchConditionRid,
		),
	).toContain(matchConditionRid);
	const elsewhere = await result(
		"POST",
		"/match-condition/getMatchConditionsForScope",
		{
			scope: { ...scope, scopingEntityRid: "ri.compass.main.folder.other" },
		},
	);
	expect(elsewhere.matchConditions).toEqual([]);
	const deletedForScope = await result(
		"POST",
		"/match-condition/deleteMatchConditionsForScope",
		{
			scope: { ...scope, scopingEntityRid: "ri.compass.main.folder.other" },
		},
	);
	expect(deletedForScope).toEqual({
		deletedMatchConditions: [],
		undeletableMatchConditions: {},
	});

	const updated = await result(
		"POST",
		"/match-condition/updateMatchCondition",
		{
			matchConditionRid,
			updatedMatchCondition: {
				type: "regexMatchCondition",
				regexMatchCondition: {
					matchConditionName: "renamed",
					description: "d",
					columnNameRegex: "origin",
					piiRegex: ".*",
					piiType: "",
					satisfyAllChecksFlag: false,
				},
			},
		},
	);
	expect(
		updated.matchCondition.regexMatchCondition.metadata.inferenceResourceName,
	).toBe("renamed");

	const action = await result(
		"POST",
		"/inference-action/putInferenceActionForScope",
		{
			scope,
			inferenceActionRequest: {
				type: "applyMarkingsAction",
				applyMarkingsAction: {
					inferenceActionName: "mark",
					description: "",
					markingIds: ["m1"],
				},
			},
		},
	);
	const actions = await result(
		"POST",
		"/inference-action/getInferenceActions",
		{
			inferenceActionRids: [action.inferenceActionRid],
		},
	);
	expect(actions.inferenceActions[0].applyMarkingsAction.markingIds).toEqual([
		"m1",
	]);

	const removed = await result(
		"POST",
		"/match-condition/deleteMatchConditionsByRids",
		{
			matchConditionRids: [matchConditionRid],
		},
	);
	expect(removed.deletedMatchConditions).toEqual([matchConditionRid]);
	const gone = await result(
		"POST",
		"/inference-action/deleteInferenceActionsByRids",
		{
			inferenceActionRids: [action.inferenceActionRid],
		},
	);
	expect(gone.deletedInferenceActions).toEqual([action.inferenceActionRid]);
	const scopedAction = await result("POST", "/inference-action/putInferenceActionForScope", {
		scope,
		inferenceActionRequest: { type: "applyMarkingsAction", applyMarkingsAction: { inferenceActionName: "scoped", markingIds: [] } },
	});
	const scopedDeletion = await result("POST", "/inference-action/deleteInferenceActionsForScope", { scope });
	expect(scopedDeletion.deletedInferenceActions).toContain(scopedAction.inferenceActionRid);
	expect((await result("POST", "/inference-action/getInferenceActions", { inferenceActionRids: [scopedAction.inferenceActionRid] })).inferenceActions).toEqual([]);
});

test("scope deletion removes persisted conditions without touching another scope", async () => {
	const entity = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const target = { ...scope, scopingEntityRid: entity };
	const other = { ...target, configScopeType: "RESOURCE_SCOPED" };
	const create = async (conditionScope: typeof scope, name: string) => {
		const response = await call("POST", "/match-condition/putMatchConditionForScope", {
			scope: conditionScope,
			matchConditionRequest: {
				type: "regexMatchCondition",
				regexMatchCondition: { matchConditionName: name, columnNameRegex: "^origin$" },
			},
		});
		expect(response.status).toBe(200);
		return (await response.json()).matchConditionRid as string;
	};
	const deleted = await create(target, "remove");
	const kept = await create(other, "keep");
	const remove = (conditionScope: typeof scope) =>
		call("POST", "/match-condition/deleteMatchConditionsForScope", { scope: conditionScope });
	try {
		const response = await remove(target);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			deletedMatchConditions: [deleted],
			undeletableMatchConditions: {},
		});
		const fetched = await call("POST", "/match-condition/getMatchConditions", {
			matchConditionRids: [deleted, kept],
		});
		expect(fetched.status).toBe(200);
		const { matchConditions } = await fetched.json();
		expect(matchConditions).toEqual([
			expect.objectContaining({
				regexMatchCondition: expect.objectContaining({ matchConditionRid: kept }),
			}),
		]);
		const all = await call("GET", "/match-condition/getAllMatchConditions");
		expect(all.status).toBe(200);
		const ids = (await all.json()).matchConditions.map(
			(entry: { regexMatchCondition?: { matchConditionRid: string } }) =>
				entry.regexMatchCondition?.matchConditionRid,
		);
		expect(ids).toContain(kept);
		expect(ids).not.toContain(deleted);
	} finally {
		await remove(other);
	}
});

test("a match condition used by a config cannot be deleted", async () => {
	const { matchConditionRid } = await result(
		"POST",
		"/match-condition/putMatchConditionForScope",
		{
			scope,
			matchConditionRequest: {
				type: "regexMatchCondition",
				regexMatchCondition: {
					matchConditionName: "used",
					description: "",
					columnNameRegex: "dest",
					piiRegex: ".*",
					piiType: "",
					satisfyAllChecksFlag: false,
				},
			},
		},
	);
	const configRid = await result(
		"POST",
		"/inference-event-listener/autoInferenceConfig",
		{
			configScope: scope,
			configName: "policy",
			configDescription: "",
			isActive: true,
			eventTypes: [],
			inferenceLogicSpecs: [
				{ matchConditions: [matchConditionRid], inferenceActions: [] },
			],
			resourceLogicalMatchers: [folderMatcher(flights)],
			scanParameters: {},
			scanSchedule: { type: "manualSchedule", manualSchedule: {} },
		},
	);
	expect(await result("GET", "/inference-event-listener/isEventListenerEnabled")).toBe(true);
	const applicable = await result(
		"GET",
		"/inference-event-listener/getApplicableAutoInferenceConfigsForResource",
		{},
		`?resourceRid=${flights}&branch=master`,
	);
	expect(applicable.map((item: any) => item.configRid)).toContain(configRid);
	const absent = await result("GET", "/inference-event-listener/getApplicableAutoInferenceConfigsForResource", {}, "?resourceRid=missing&branch=master");
	expect(absent).toEqual([]);
	const triggered = await result("POST", "/inference-event-listener/triggerQuery", { configRid });
	expect(triggered).toStartWith("ri.inference.main.trigger-query-id.");
	const blocked = await result(
		"POST",
		"/match-condition/deleteMatchConditionsByRids",
		{
			matchConditionRids: [matchConditionRid],
		},
	);
	expect(blocked.deletedMatchConditions).toEqual([]);
	expect(blocked.undeletableMatchConditions[matchConditionRid].type).toBe(
		"resourceUsedInAutoInferencePolicy",
	);
	const blockedForScope = await result(
		"POST",
		"/match-condition/deleteMatchConditionsForScope",
		{ scope },
	);
	expect(blockedForScope.deletedMatchConditions).toEqual([]);
	expect(
		blockedForScope.undeletableMatchConditions[matchConditionRid].type,
	).toBe("resourceUsedInAutoInferencePolicy");

	const config = await result(
		"GET",
		"/inference-event-listener/autoInferenceConfig",
		{},
		`?configRid=${configRid}`,
	);
	expect(config).toMatchObject({
		configRid,
		isActive: true,
		metadata: { inferenceResourceName: "policy" },
	});
	const listed = await result(
		"POST",
		"/inference-event-listener/autoInferenceConfigsByScope",
		scope,
	);
	expect(listed.map((c: any) => c.configRid)).toContain(configRid);

	await call("PUT", "/inference-event-listener/autoInferenceConfig", {
		configRid,
		configName: "policy",
		isActive: false,
		inferenceLogicSpecs: config.inferenceLogicSpecs,
		resourceLogicalMatchers: config.resourceLogicalMatchers,
	});
	const toggled = await result(
		"GET",
		"/inference-event-listener/autoInferenceConfig",
		{},
		`?configRid=${configRid}`,
	);
	expect(toggled.isActive).toBe(false);
	const inactive = await result("GET", "/inference-event-listener/getApplicableAutoInferenceConfigsForResource", {}, `?resourceRid=${flights}`);
	expect(inactive.map((item: any) => item.configRid)).not.toContain(configRid);
	const deletedByScope = await call("DELETE", "/inference-event-listener/deleteAutoInferenceConfigsForScope", { scope });
	expect(deletedByScope.status).toBe(200);

	await call(
		"DELETE",
		"/inference-event-listener/autoInferenceConfig",
		{},
		`?autoInferenceConfigRid=${configRid}`,
	);
	const after = await result(
		"POST",
		"/inference-event-listener/autoInferenceConfigsByScope",
		scope,
	);
	expect(after.map((c: any) => c.configRid)).not.toContain(configRid);
});

test("a running inference scan accepts a cancellation selector", async () => {
	const { triggerQueryRid } = await result("POST", "/dispatch-v2/runInferrerV8", {
		scopeRid: home,
		triggerQuery: {
			triggerQueryLogic: { type: "scanAllResourcesInFilter", scanAllResourcesInFilter: {
				resourceFilter: { resourceLogicalMatchers: [folderMatcher(flights)] },
			} },
			matchConditionRids: [], inferenceActionRids: [], scanParameters: {},
		},
	});
	const selector = { type: "triggerQueryRid", triggerQueryRid };
	const possible = await result("POST", "/inference-run-service/canCancelInferenceScans", { cancellationSelectors: [selector] });
	expect(possible.cancelPossible).toContainEqual(selector);
	const cancelled = await result("POST", "/inference-run-service/cancelInferenceScans", { cancellationSelector: selector });
	expect(cancelled.cancelRequested).toContainEqual(selector);
	const query = await result("POST", "/inference-run-service/getTriggerQueryProgresses", { triggerQueryRids: [triggerQueryRid] });
	expect(query.triggerQueryProgresses[0].triggerQueryProgress.cancellingUserId).toBe(me.id);
});

test("a one-time scan collects datasets, scans them and reports statistics", async () => {
	const { matchConditionRid } = await result(
		"POST",
		"/match-condition/putMatchConditionForScope",
		{
			scope,
			matchConditionRequest: {
				type: "regexMatchCondition",
				regexMatchCondition: {
					matchConditionName: "dest",
					description: "",
					columnNameRegex: "^dest$",
					piiRegex: ".*",
					piiType: "",
					satisfyAllChecksFlag: false,
				},
			},
		},
	);
	const filter = { resourceLogicalMatchers: [folderMatcher(home)] };
	const { count } = await result(
		"POST",
		"/dispatch-v2/countNumDatasetsToScan",
		{
			resourceFilter: filter,
			limit: 100,
		},
	);
	expect(count).toBeGreaterThan(0);

	const { triggerQueryRid } = await result(
		"POST",
		"/dispatch-v2/runInferrerV8",
		{
			scopeRid: home,
			triggerQuery: {
				triggerQueryLogic: {
					type: "scanAllResourcesInFilter",
					scanAllResourcesInFilter: {
						branchToScan: "master",
						resourceFilter: filter,
					},
				},
				matchConditionRids: [matchConditionRid],
				inferenceActionRids: [],
				scanParameters: {},
			},
		},
	);

	let queries: any;
	for (let attempt = 0; attempt < 2400; attempt++) {
		queries = await result("POST", "/inference-run-service/getTriggerQueries", {
			triggerQuerySelector: { type: "byScope", byScope: home },
			maxPageSize: 10,
		});
		const entry = queries.triggerQueries.find(
			(q: any) => q.triggerQueryRid === triggerQueryRid,
		);
		if (entry?.triggerQueryProgress.completionTimestampMillis) break;
		await Bun.sleep(50);
	}
	const entry = queries.triggerQueries.find(
		(q: any) => q.triggerQueryRid === triggerQueryRid,
	);
	expect(entry.triggerQueryProgress.triggerQueryDecompositionStatus).toBe(
		"ALL_DATASETS_COLLECTED",
	);
	expect(entry.triggerQueryRecord.scopeRid).toBe(home);

	const stats = await result(
		"POST",
		"/inference-run-service/getScanQueueStatistics",
		{
			scanQueueIds: [{ type: "triggerQuery", triggerQuery: triggerQueryRid }],
		},
	);
	const [{ scanQueueStatistics }] = stats.scanQueueStatistics;
	expect(scanQueueStatistics.numberOfFinishedScansWithMatches).toBeGreaterThan(
		0,
	);
	expect(scanQueueStatistics.numberOfQueuedScans).toBe(0);
	expect(scanQueueStatistics.numberOfActiveScans).toBe(0);

	const progresses = await result(
		"POST",
		"/inference-run-service/getTriggerQueryProgresses",
		{
			triggerQueryRids: [triggerQueryRid],
		},
	);
	expect(progresses.triggerQueryProgresses[0].triggerQueryRid).toBe(
		triggerQueryRid,
	);

	const cancel = await result(
		"POST",
		"/inference-run-service/canCancelInferenceScans",
		{
			cancellationSelectors: [{ type: "triggerQueryRid", triggerQueryRid }],
		},
	);
	expect(cancel.cancelPossible).toEqual([]);
	const cancelFinished = await result("POST", "/inference-run-service/cancelInferenceScans", { cancellationSelector: { type: "triggerQueryRid", triggerQueryRid } });
	expect(cancelFinished.cancelRequested).toEqual([]);
	const history = await result("POST", "/inference-run-service/getScanHistory", { datasetRid: flights });
	expect(history.records.length).toBeGreaterThan(0);
	const recordId = history.records[0].datasetScanFsmId;
	expect(recordId).toBeDefined();
	const missing = await result("POST", "/inference-run-service/getScanHistory", { datasetRid: "missing" });
	expect(missing.records).toEqual([]);
	const rescanned = await call("POST", "/inference-run-service/reScanResource", { reScanResourceSelector: { byDatasetScanRecordId: recordId } });
	expect(rescanned.status).toBe(200);
}, 180_000);

const runScanAndWait = async (payload: unknown) => {
	const { triggerQueryRid } = await result(
		"POST",
		"/dispatch-v2/runInferrerV8",
		payload,
	);
	for (let attempt = 0; attempt < 2400; attempt++) {
		const scan = inferenceScanData(triggerQueryRid);
		if (scan?.completionTimestampMillis) return triggerQueryRid;
		await Bun.sleep(50);
	}
	return triggerQueryRid;
};

test("inferenceScanData exposes a one-time scan with records for the graphql gateway", async () => {
	const { matchConditionRid } = await result(
		"POST",
		"/match-condition/putMatchConditionForScope",
		{
			scope,
			matchConditionRequest: {
				type: "regexMatchCondition",
				regexMatchCondition: {
					matchConditionName: "dest",
					description: "",
					columnNameRegex: "^dest$",
					piiRegex: ".*",
					piiType: "",
					satisfyAllChecksFlag: false,
				},
			},
		},
	);
	const filter = { resourceLogicalMatchers: [folderMatcher(home)] };
	const triggerQueryRid = await runScanAndWait({
		scopeRid: home,
		triggerQuery: {
			triggerQueryLogic: {
				type: "scanAllResourcesInFilter",
				scanAllResourcesInFilter: {
					branchToScan: "master",
					resourceFilter: filter,
				},
			},
			matchConditionRids: [matchConditionRid],
			inferenceActionRids: [],
			scanParameters: {},
		},
	});
	const scan = inferenceScanData(triggerQueryRid);
	expect(scan).toBeTruthy();
	if (!scan) return;
	expect(scan.scopeRid).toBe(home);
	expect(scan.includedResourceRids).toContain(home);
	expect(scan.matchConditions).toHaveLength(1);
	expect(scan.decompositionStatus).toBe("ALL_DATASETS_COLLECTED");
	expect(scan.totalNumberOfDatasets).toBe(scan.records.length);
	expect(scan.summary.completedWithMatches).toBeGreaterThan(0);
	const matched = scan.records.find(
		(record) => record.status === "SUCCEEDED_WITH_MATCHES",
	);
	expect(matched).toBeTruthy();
	expect(matched?.columnMatches.length).toBeGreaterThan(0);
	expect(inferenceScanData("ri.inference.main.trigger-query-id.missing")).toBe(
		undefined,
	);
}, 180_000);

test("an apply-markings action runs after a scan and marks matched datasets", async () => {
	const { matchConditionRid } = await result(
		"POST",
		"/match-condition/putMatchConditionForScope",
		{
			scope,
			matchConditionRequest: {
				type: "regexMatchCondition",
				regexMatchCondition: {
					matchConditionName: "dest",
					description: "",
					columnNameRegex: "^dest$",
					piiRegex: ".*",
					piiType: "",
					satisfyAllChecksFlag: false,
				},
			},
		},
	);
	const { inferenceActionRid } = await result(
		"POST",
		"/inference-action/putInferenceActionForScope",
		{
			scope,
			inferenceActionRequest: {
				type: "applyMarkingsAction",
				applyMarkingsAction: {
					inferenceActionName: "tag sensitive",
					description: "",
					markingIds: ["marking-inference-test"],
					shouldReApplyMarkings: false,
				},
			},
		},
	);
	const filter = { resourceLogicalMatchers: [folderMatcher(home)] };
	const triggerQueryRid = await runScanAndWait({
		scopeRid: home,
		triggerQuery: {
			triggerQueryLogic: {
				type: "scanAllResourcesInFilter",
				scanAllResourcesInFilter: {
					branchToScan: "master",
					resourceFilter: filter,
				},
			},
			matchConditionRids: [matchConditionRid],
			inferenceActionRids: [inferenceActionRid],
			scanParameters: {},
		},
	});
	const scan = inferenceScanData(triggerQueryRid);
	expect(scan).toBeTruthy();
	if (!scan) return;
	expect(scan.inferenceActions).toHaveLength(1);
	expect(scan.postScanActionRecords).toHaveLength(1);
	const [record] = scan.postScanActionRecords;
	expect(record.inferenceActionRid).toBe(inferenceActionRid);
	expect(record.status).toBe("COMPLETE");
	expect(record.processedDatasetRids.length).toBeGreaterThan(0);
	expect(record.processedDatasetRids).toContain(flights);
	const resource = byRid(flights);
	expect(resource?.markings).toContain("marking-inference-test");
	const triggerQuery = { type: "triggerQuery", triggerQuery: triggerQueryRid };
	const runPost = await result("POST", "/inference-run-service/runPostScanAction", {
		runPostScanActionsSelector: triggerQuery,
		scopeRid: home,
		actionsToReverse: [],
		actionsToPerform: [inferenceActionRid],
		datasetScanFsmIds: [],
	});
	expect(runPost.postScanActionProgress.length).toBeGreaterThan(0);
	const [manual] = runPost.postScanActionProgress;
	expect(manual.inferenceActionRid).toBe(inferenceActionRid);
	const oneProgress = await result("POST", "/inference-run-service/getPostScanActionProgress", {
		postScanActionRecordIds: [manual.id],
	});
	expect(oneProgress.postScanActionProgress).toHaveLength(1);
	expect(oneProgress.postScanActionProgress[0].id).toBe(manual.id);
	const queueProgress = await result("POST", "/inference-run-service/getPostScanActionProgressesByScanQueueId", {
		scanQueueIds: [triggerQuery],
	});
	expect(queueProgress.postScanActionProgresses).toHaveLength(1);
	expect(queueProgress.postScanActionProgresses[0].postScanActionProgress.some((record: any) => record.id === manual.id)).toBe(true);
	const register = await call("POST", "/inference-run-service/registerOutputProcessingStart", {}, `?runRid=${manual.id}&outputRid=ri.foundry.main.dataset.output`);
	expect(register.status).toBe(200);
	const withOutput = await result("POST", "/inference-run-service/getPostScanActionProgress", {
		postScanActionRecordIds: [manual.id],
	});
	expect(withOutput.postScanActionProgress[0].outputRid).toBe("ri.foundry.main.dataset.output");
	expect((await call("POST", "/inference-run-service/runPostScanAction", {
		runPostScanActionsSelector: triggerQuery,
		scopeRid: home,
		actionsToReverse: [inferenceActionRid],
		actionsToPerform: [],
		datasetScanFsmIds: [],
	})).status).toBe(400);
}, 180_000);

test("graphql scan view exposes one-time scan details without null collections", async () => {
	const { matchConditionRid } = await result(
		"POST",
		"/match-condition/putMatchConditionForScope",
		{
			scope,
			matchConditionRequest: {
				type: "regexMatchCondition",
				regexMatchCondition: {
					matchConditionName: "dest gql",
					description: "",
					columnNameRegex: "^dest$",
					piiRegex: ".*",
					piiType: "",
					satisfyAllChecksFlag: false,
				},
			},
		},
	);
	const { inferenceActionRid } = await result(
		"POST",
		"/inference-action/putInferenceActionForScope",
		{
			scope,
			inferenceActionRequest: {
				type: "applyMarkingsAction",
				applyMarkingsAction: {
					inferenceActionName: "mark gql",
					description: "",
					markingIds: ["m1"],
				},
			},
		},
	);
	const { triggerQueryRid } = await result("POST", "/dispatch-v2/runInferrerV8", {
		scopeRid: home,
		triggerQuery: {
			triggerQueryLogic: {
				type: "scanAllResourcesInFilter",
				scanAllResourcesInFilter: {
					branchToScan: "master",
					resourceFilter: { resourceLogicalMatchers: [folderMatcher(home)] },
				},
			},
			matchConditionRids: [matchConditionRid],
			inferenceActionRids: [inferenceActionRid],
			scanParameters: {},
		},
	});
	for (let attempt = 0; attempt < 2400; attempt++) {
		const view = inferenceScanView(triggerQueryRid);
		if (view?.status?.__typename === "InferenceOneTimeScanStatus_Complete") break;
		await Bun.sleep(50);
	}
	const view = inferenceScanView(triggerQueryRid);
	expect(view?.__typename).toBe("InferenceScan_OneTime");
	expect(view?.filter).not.toBeNull();
	expect(Array.isArray(view?.matchConditions)).toBe(true);
	expect(Array.isArray(view?.inferenceActions)).toBe(true);
	expect(view?.matchConditions[0]?.rid).toBe(matchConditionRid);
	expect(view?.inferenceActions[0]?.rid).toBe(inferenceActionRid);
}, 180_000);

const clearTestMarkings = () => {
	for (const marked of resources)
		marked.markings = marked.markings?.filter((id) => id !== "m1" && id !== "marking-inference-test");
};

afterAll(clearTestMarkings);

test("overlap match conditions are evaluated", async () => {
	clearTestMarkings();
	const { matchConditionRid } = await result(
		"POST",
		"/match-condition/putMatchConditionForScope",
		{
			scope,
			matchConditionRequest: {
				type: "overlapMatchCondition",
				overlapMatchCondition: {
					matchConditionName: "overlap",
					description: "",
					piiDatasetRid: flights,
					piiColumnName: "dest",
					piiContentThresholdPercentage: 1,
					isCaseSensitive: false,
				},
			},
		},
	);
	const { triggerQueryRid } = await result("POST", "/dispatch-v2/runInferrerV8", {
		scopeRid: home,
		triggerQuery: {
			triggerQueryLogic: {
				type: "scanAllResourcesInFilter",
				scanAllResourcesInFilter: {
					branchToScan: "master",
					resourceFilter: { resourceLogicalMatchers: [folderMatcher(home)] },
				},
			},
			matchConditionRids: [matchConditionRid],
			inferenceActionRids: [],
			scanParameters: {},
		},
	});
	let records: any[] = [];
		for (let attempt = 0; attempt < 2400; attempt++) {
		const queries = await result("POST", "/inference-run-service/getTriggerQueries", {
			triggerQuerySelector: { type: "byScope", byScope: home },
			maxPageSize: 20,
		});
		const query = queries.triggerQueries.find((entry: any) => entry.triggerQueryRid === triggerQueryRid);
		if (!query?.triggerQueryProgress.completionTimestampMillis) {
			await Bun.sleep(50);
			continue;
		}
		records = (await result("POST", "/inference-run-service/getDatasetScanRecords", {})).datasetScanRecords.filter((record: any) => record.triggerQueryRid === triggerQueryRid);
		break;
	}
	expect(records.some((record) => record.matches.some((match: any) => match.matchConditionRid === matchConditionRid))).toBe(true);
}, 180_000);

test("unknown endpoints are 404", async () => {
	expect((await call("GET", "/nope")).status).toBe(404);
});

test("a run request without a trigger query is rejected instead of crashing the scan", async () => {
	const response = await call("POST", "/dispatch-v2/runInferrerV8", { scopeRid: home });
	expect(response.status).toBe(400);
	expect((await response.json()).errorName).toBe("Inference:MissingTriggerQuery");
	const empty = await result("POST", "/dispatch-v2/runInferrerV8", {
		scopeRid: home,
		triggerQuery: {},
	});
	expect(empty.triggerQueryRid).toBeString();
});

test("proposal generation uses a configured model and validates examples", async () => {
	const seen: string[] = [];
	const server = Bun.serve({ port: 0, async fetch(request) {
		const body = await request.json() as { messages: { content: string }[] };
		seen.push(JSON.stringify(body.messages));
		const response = JSON.stringify({ proposedRegex: "^[A-Z]{3}$", matchingExamples: ["LAX", "bad"] });
		return new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: response } }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
	} });
	const now = new Date().toISOString();
	await saveProvider({ id: "proposaltest", name: "proposal test", type: "openai-compatible", baseUrl: `http://localhost:${server.port}/v1`, apiKey: "test", keyHint: null, models: ["fake"], createdAt: now, updatedAt: now });
	try {
		const model = catalog().find(entry => entry.provider.id === "proposaltest");
		if (!model) throw new Error("missing model");
		const response = await result("POST", "/lms/requestProposal", { modelRid: model.rid, namespaceRid: home, proposalUserInput: { type: "proposeMatchCondition", proposeMatchCondition: "airport codes" } });
		expect(response.output).toEqual({ type: "proposeMatchCondition", proposeMatchCondition: { proposedRegex: "^[A-Z]{3}$", matchingExamples: ["LAX"] } });
		expect(seen[0]).toContain("airport codes");
	} finally {
		await removeProvider("proposaltest");
		server.stop(true);
	}
});

test("llm match conditions resolve registered model rids through the catalog", async () => {
	const fake = startFakeProvider();
	const now = new Date().toISOString();
	await saveProvider({
		id: "inferfake",
		name: "Inference fake",
		type: "openai-compatible",
		baseUrl: `${fake.url}/v1`,
		apiKey: "sk-test-inference",
		keyHint: null,
		models: ["fake-gpt"],
		createdAt: now,
		updatedAt: now,
	});
	const model = catalog().find((entry) => entry.provider.id === "inferfake");
	if (!model) throw new Error("fake model missing from catalog");
	try {
		const proposal = await result("POST", "/lms/requestProposal", {
			modelRid: model.rid,
			namespaceRid: home,
			proposalUserInput: { type: "proposeMatchCondition", proposeMatchCondition: "airport codes" },
		});
		expect(proposal.output.type).toBe("proposalFailure");
		expect(fake.seen.some((entry) => JSON.stringify(entry.body).includes("airport codes"))).toBe(true);
		const { matchConditionRid } = await result(
			"POST",
			"/match-condition/putMatchConditionForScope",
			{
				scope,
				matchConditionRequest: {
					type: "llmMatchCondition",
					llmMatchCondition: {
						matchConditionName: "llm registered",
						description: "",
						columnNamePrompt: "Is this column an airport code?",
						satisfyAllChecksFlag: true,
						model: { type: "registeredModel", registeredModel: { rid: model.rid } },
					},
				},
			},
		);
		const { triggerQueryRid } = await result("POST", "/dispatch-v2/runInferrerV8", {
			scopeRid: home,
			triggerQuery: {
				triggerQueryLogic: {
					type: "scanAllResourcesInFilter",
					scanAllResourcesInFilter: {
						branchToScan: "master",
						resourceFilter: { resourceLogicalMatchers: [folderMatcher(home)] },
					},
				},
				matchConditionRids: [matchConditionRid],
				inferenceActionRids: [],
				scanParameters: {},
			},
		});
		let records: any[] = [];
		for (let attempt = 0; attempt < 400; attempt++) {
			const queries = await result("POST", "/inference-run-service/getTriggerQueries", {
				triggerQuerySelector: { type: "byScope", byScope: home },
				maxPageSize: 50,
			});
			const query = queries.triggerQueries.find((entry: any) => entry.triggerQueryRid === triggerQueryRid);
			if (!query?.triggerQueryProgress.completionTimestampMillis) {
				await Bun.sleep(50);
				continue;
			}
			records = (await result("POST", "/inference-run-service/getDatasetScanRecords", {})).datasetScanRecords.filter((record: any) => record.triggerQueryRid === triggerQueryRid);
			break;
		}
		expect(records.some((record) => record.matches.some((match: any) => match.matchConditionRid === matchConditionRid))).toBe(true);
		expect(fake.seen.some((entry) => entry.path === "/v1/chat/completions")).toBe(true);
	} finally {
		await removeProvider("inferfake");
		fake.stop();
	}
});
