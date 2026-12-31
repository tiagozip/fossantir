import { expect, test } from "bun:test";
import { byRid, childrenOf, notifyTransactionCommit } from "../lib/store";
import aiFde from "../services/ai-fde";
import service, {
	healthCheck,
	snoozeHealthChecks,
	unsnoozeHealthChecks,
	updateHealthCheck,
} from "../services/data-health";
import marketplaceInstall, {
	installationsOf,
} from "../services/marketplace-install";
import {
	listNotifications,
	notificationResolvers,
} from "../services/notifications";

const request = async (path: string, input?: unknown) => {
	const target = path === "/monitoring/global/statuses" ? aiFde : service;
	const url = new URL(`http://localhost${target.prefix}${path}`);
	const req = new Request(
		url,
		input === undefined
			? undefined
			: { method: "POST", body: JSON.stringify(input) },
	);
	const response = await target.handle({
		req,
		url,
		path: url.pathname,
		method: req.method,
		body: async () => input,
	});
	return response?.json();
};

test("filters reports before pagination and preserves check configuration", async () => {
	const first = await request("/overview/v3/filter/sorted?pageSize=1", {
		filter: { statuses: ["PASSED"] },
		sort: [{ key: "CHECK_RUN_TIME", order: "DESC" }],
	});
	expect(first.reports).toHaveLength(1);
	expect(first.pageToken).toBe("1");
	const check = first.reports[0].check;
	expect(check.participants[0].columnNames).toEqual([]);
	const filtered = await request("/overview/v3/filter/sorted", {
		filter: { datasetRids: [check.datasetRid], checkNames: [check.checkName] },
	});
	expect(filtered.reports).toHaveLength(1);
	expect(filtered.reports[0].check.checkRid).toBe(check.checkRid);
	const empty = await request("/overview/v3/filter/sorted", {
		filter: { datasetRids: ["missing"] },
	});
	expect(empty).toEqual({ reports: [], pageToken: null });
	const latest = await request("/checks/reports/v2/latest", [check.checkRid]);
	expect(latest[check.checkRid][0].result.status).toBe("PASSED");
});

test("shares pause and subscription state between GraphQL and Conjure", async () => {
	const page = await request("/overview/v3/filter/sorted", { filter: {} });
	const checkRid = page.reports[0].check.checkRid;
	const metadata = (rid: string) => ({ rid });
	expect(
		healthCheck(checkRid, metadata)?.configuration.subjectsV2[0].resource.rid,
	).toBe(page.reports[0].check.datasetRid);
	updateHealthCheck(
		{ checkRid, isPaused: true, severity: "CRITICAL" },
		metadata,
	);
	expect(await request("/checks/state/pause", [checkRid])).toEqual({
		[checkRid]: true,
	});
	expect(await request("/notifications/subscribed/all", {})).toEqual({
		checks: { [checkRid]: "CRITICAL" },
		pageToken: null,
	});
	expect(
		await request("/notifications/subscribed/permission", [checkRid]),
	).toEqual({ [checkRid]: "CRITICAL" });
	updateHealthCheck({ checkRid, isPaused: false, unsubscribe: true }, metadata);
	expect(healthCheck(checkRid, metadata)?.isPaused).toBe(false);
	expect(healthCheck("missing", metadata)).toBeNull();
});

test("supplies metadata required by the check picker", async () => {
	const types = await request("/checks/v2/available");
	expect(types).toHaveLength(5);
	expect(
		types.find((type: { checkName: string }) => type.checkName === "rowCount")
			?.isCheckCreationAllowed,
	).toBe(false);
	for (const type of types) {
		expect(type.supportedTargetTypes).toEqual(["DATASET"]);
		expect(type.validationInfos).toEqual([]);
		expect(["ZERO", "ONE"]).toContain(type.columnArity);
		expect(type.eventType).toBeTruthy();
	}
	expect(await request("/checkgroups/all")).toEqual([]);
});

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/data-health/api${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => input,
	});
	return { status: response?.status, body: await response?.json() };
};

const firstCheck = async () =>
	(await request("/overview/v3/filter/sorted", { filter: {} })).reports[0].check
		.checkRid as string;

test("creates, edits and deletes checks", async () => {
	const created = await call("POST", "/checks/v2", {
		checkName: "freshness",
		participants: [
			{
				datasetRid: "ri.foundry.main.dataset.orders",
				branchId: "master",
				columnNames: [],
			},
		],
		validations: [],
		subjects: [],
	});
	const rid = created.body as string;
	expect(rid).toStartWith("ri.data-health.main.check.");
	expect((await call("GET", `/checks/v2/${rid}`)).body.datasetRid).toBe(
		"ri.foundry.main.dataset.orders",
	);
	await call("POST", `/checks/v2/${rid}`, { checkIntent: "keep fresh" });
	expect((await call("GET", `/checks/v2/${rid}`)).body.checkIntent).toBe(
		"keep fresh",
	);
	const derived = await firstCheck();
	await call("POST", `/checks/v2/${derived}`, { notes: "edited" });
	expect((await call("GET", `/checks/v2/${derived}`)).body.notes).toBe(
		"edited",
	);
	await call("DELETE", `/checks/v2/${derived}`);
	expect((await call("GET", `/checks/v2/${derived}`)).status).toBe(404);
	expect(
		await call("GET", "/checks/v2/ri.foundry.main.dataset.flights/master"),
	).toMatchObject({ status: 200 });
	await call("DELETE", `/checks/v2/${rid}`);
	expect((await call("GET", `/checks/v2/${rid}`)).status).toBe(404);
});

test("records failed validation severities and ranks reports by severity", async () => {
	const moderateCreate = await call("POST", "/checks/v2", {
		checkName: "freshness",
		participants: [
			{
				datasetRid: "ri.foundry.main.dataset.missing-moderate",
				branchId: "master",
				columnNames: [],
			},
		],
		validations: [
			{
				type: "transactionCommitted",
				transactionCommitted: { severity: "MODERATE" },
			},
		],
	});
	const criticalCreate = await call("POST", "/checks/v2", {
		checkName: "freshness",
		participants: [
			{
				datasetRid: "ri.foundry.main.dataset.missing-critical",
				branchId: "master",
				columnNames: [],
			},
		],
		validations: [
			{
				type: "transactionCommitted",
				transactionCommitted: { severity: "CRITICAL" },
			},
		],
	});
	const moderateRid = moderateCreate.body as string;
	const criticalRid = criticalCreate.body as string;
	await request("/evaluate", { checkRids: [moderateRid, criticalRid] });

	const metadata = (rid: string) => ({ rid });
	expect(
		healthCheck(moderateRid, metadata)?.reports[0].result.highestFailedSeverity,
	).toBe("MODERATE");
	expect(
		healthCheck(criticalRid, metadata)?.reports[0].result.highestFailedSeverity,
	).toBe("CRITICAL");

	const asc = await request("/overview/v3/filter/sorted", {
		filter: {
			datasetRids: [
				"ri.foundry.main.dataset.missing-moderate",
				"ri.foundry.main.dataset.missing-critical",
			],
		},
		sort: [{ key: "SEVERITY", order: "ASC" }],
	});
	expect(
		asc.reports.map((r: { check: { checkRid: string } }) => r.check.checkRid),
	).toEqual([criticalRid, moderateRid]);
	expect(asc.reports[0].result.validations[0]).toMatchObject({
		status: "FAILED",
		validation: {
			type: "transactionCommitted",
			transactionCommitted: { severity: "CRITICAL" },
		},
	});

	const desc = await request("/overview/v3/filter/sorted", {
		filter: {
			datasetRids: [
				"ri.foundry.main.dataset.missing-moderate",
				"ri.foundry.main.dataset.missing-critical",
			],
		},
		sort: [{ key: "SEVERITY", order: "DESC" }],
	});
	expect(
		desc.reports.map((r: { check: { checkRid: string } }) => r.check.checkRid),
	).toEqual([moderateRid, criticalRid]);

	await call("DELETE", "/checks/v2/bulk", [moderateRid, criticalRid]);
});

test("snoozes and unsnoozes checks", async () => {
	const rid = await firstCheck();
	const metadata = (item: string) => ({ rid: item });
	await snoozeHealthChecks(
		{
			checkRids: [rid],
			snoozeReason: "maintenance",
			snoozeUntil: new Date(Date.now() + 60000).toISOString(),
			unsnoozeOnCheckPass: false,
		},
		metadata,
	);
	expect(healthCheck(rid, metadata)?.snoozeDetails?.reason).toBe("maintenance");
	expect(
		(await call("POST", "/checks/state/snooze-details", [rid])).body[rid]
			.reason,
	).toBe("maintenance");
	await unsnoozeHealthChecks({ checkRids: [rid] }, metadata);
	expect(healthCheck(rid, metadata)?.snoozeDetails).toBeNull();
});

test("filters and pages global statuses from evaluated monitor rules", async () => {
	const view = await call("POST", "/monitoring/v2/views", {
		name: "global statuses", parentFolderRid: "ri.compass.main.folder.proj-demo", checks: [],
	});
	const path = `/monitoring/v2/monitoring-view/${view.body.monitoringViewRid}/rules`;
	const created = await call("PUT", path, { requests: [
		rowCountRequest("high firing", "LESS_THAN", 1e9),
		rowCountRequest("high passing", "GREATER_THAN", 1e9),
	] });
	const [firing, passing] = created.body.monitorRules;
	const all = await request("/monitoring/global/statuses", {
		filter: { targetRids: ["ri.foundry.main.dataset.flights"] }, limit: 1,
	});
	expect(all.statusReports).toHaveLength(1);
	expect(all.pageToken).toBeTruthy();
	const next = await request("/monitoring/global/statuses", {
		filter: { targetRids: ["ri.foundry.main.dataset.flights"] }, pageToken: all.pageToken, limit: 1,
	});
	expect(new Set([...all.statusReports, ...next.statusReports].map((item: { monitorRuleRid: string }) => item.monitorRuleRid))).toEqual(new Set([firing.rid, passing.rid]));
	const filtered = await request("/monitoring/global/statuses", {
		filter: { targetRids: ["ri.foundry.main.dataset.flights"], monitorStatusesV2: [{ type: "firing", firing: { severity: "HIGH" } }] },
	});
	expect(filtered.statusReports.map((item: { monitorRuleRid: string }) => item.monitorRuleRid)).toEqual([firing.rid]);
	await call("DELETE", path, { monitorRuleRids: [firing.rid, passing.rid] });
});

test("creates monitoring views as Compass resources", async () => {
	const created = await call("POST", "/monitoring/v2/views", {
		name: "Orders view",
		description: "d",
		parentFolderRid: "ri.compass.main.folder.proj-demo",
		checks: [],
	});
	const rid = created.body.monitoringViewRid as string;
	expect(byRid(rid)?.name).toBe("Orders view");
	expect(
		(await call("GET", `/monitoring/views/${rid}`)).body.monitoringView
			.checkGroupRids,
	).toEqual([]);
	expect(
		(await call("GET", `/monitoring/v2/monitoring-view/${rid}/rules`)).body,
	).toEqual({ monitorRules: [] });
});

test("adds and removes checks from a monitoring view", async () => {
	const { body: { monitoringViewRid: rid } } = await call("POST", "/monitoring/v2/views", { name: "Check membership" });
	const { body: checks } = await call("GET", "/checks/v2/ri.foundry.main.dataset.flights/master");
	const checkRid = checks[0].checkRid;
	const membership = async () => (await call("GET", `/monitoring/views/${rid}`)).body.monitoringView.checkRids;
	expect((await call("POST", `/monitoring/checks/${rid}/add`, [checkRid, checkRid, "missing"])).status).toBe(200);
	expect(await membership()).toEqual([checkRid]);
	expect((await call("POST", `/monitoring/checks/${rid}/remove`, [checkRid])).status).toBe(200);
	expect(await membership()).toEqual([]);
});

test("creates, lists and deletes monitor rules", async () => {
	const view = await call("POST", "/monitoring/v2/views", {
		name: "rules view",
		parentFolderRid: "ri.compass.main.folder.proj-demo",
		checks: [],
	});
	const rules = `/monitoring/v2/monitoring-view/${view.body.monitoringViewRid}/rules`;
	const created = await call("PUT", rules, {
		requests: [
			{
				monitorName: "rows",
				monitorDescription: "",
				templateRid: "ri.data-health.main.monitor-template.dataset-row-count",
				templateVersion: 1,
				scope: {},
				targetType: "DATASET",
				condition: {},
			},
		],
	});
	expect(created.status).toBe(200);
	const [rule] = created.body.monitorRules;
	expect(rule.name).toBe("rows");
	expect((await call("GET", rules)).body.monitorRules).toEqual([rule]);
	expect(
		(await call("GET", "/monitoring/v2/target-types/DATASET/templates")).body
			.availableTemplates,
	).toHaveLength(3);
	await call("DELETE", rules, { monitorRuleRids: [rule.rid] });
	expect((await call("GET", rules)).body).toEqual({ monitorRules: [] });
	expect(
		(
			await call("PUT", "/monitoring/v2/monitoring-view/missing/rules", {
				requests: [],
			})
		).status,
	).toBe(404);
});

const flightsRid = "ri.foundry.main.dataset.flights";
const flightsScope = {
	include: {
		base: {
			singleTargetScope: {
				target: { rid: flightsRid, type: "DATASET" },
				type: "singleTargetScope",
			},
			type: "base",
		},
		type: "base",
	},
	scopeSpecifiers: [{ key: "BRANCH_ID", value: "master" }],
};

const rowCountRequest = (
	monitorName: string,
	comparator: string,
	double: number,
) => ({
	monitorName,
	monitorDescription: "",
	templateRid: "ri.data-health.main.monitor-template.dataset-row-count",
	templateVersion: 1,
	scope: flightsScope,
	targetType: "DATASET",
	condition: {
		condition: {
			thresholds: { HIGH: { double, type: "double" } },
			comparator,
			unit: { baseUnit: "NONE" },
		},
		type: "condition",
	},
});

test("evaluates monitor rule row counts and records pass and fail history", async () => {
	const view = await call("POST", "/monitoring/v2/views", {
		name: "evaluated view",
		parentFolderRid: "ri.compass.main.folder.proj-demo",
		checks: [],
	});
	const rules = `/monitoring/v2/monitoring-view/${view.body.monitoringViewRid}/rules`;
	const created = await call("PUT", rules, {
		requests: [
			rowCountRequest("above a billion", "GREATER_THAN", 1e9),
			rowCountRequest("below a billion", "LESS_THAN", 1e9),
		],
	});
	const [passing, failing] = created.body.monitorRules;
	const checkOf = (rule: { rid: string }) =>
		`ri.data-health.main.check.rowCount.${rule.rid.split(".").at(-1)}.${flightsRid}.master`;
	const passingRid = checkOf(passing);
	const failingRid = checkOf(failing);

	const passed = await call("GET", `/checks/v2/${passingRid}`);
	expect(passed.status).toBe(200);
	expect(passed.body.displayName).toBe("above a billion");

	const latest = await request(`/checks/reports/v2/latest?limit=5`, [
		passingRid,
		failingRid,
	]);
	expect(latest[passingRid][0].result.status).toBe("PASSED");
	expect(latest[failingRid][0].result.status).toBe("FAILED");
	expect(latest[failingRid][0].result.message).toContain(
		"less than 1000000000",
	);

	await request("/evaluate", { checkRids: [failingRid] });
	const history = await request(`/checks/reports/v2/latest?limit=5`, [
		failingRid,
	]);
	expect(history[failingRid].length).toBeGreaterThanOrEqual(2);
	const report = await call(
		"GET",
		`/checks/reports/v2/${history[failingRid][0].checkReportRid}`,
	);
	expect(report.body.result.status).toBe("FAILED");
	expect(report.body.check.checkRid).toBe(failingRid);

	await call("DELETE", rules, { monitorRuleRids: [passing.rid, failing.rid] });
	expect((await call("GET", `/checks/v2/${failingRid}`)).status).toBe(404);
});

test("evaluates a dataset's checks after a transaction commits", async () => {
	const freshness = `ri.data-health.main.check.freshness.master.${flightsRid}`;
	const before = (
		await request("/checks/reports/v2/latest?limit=100", [freshness])
	)[freshness].length;
	notifyTransactionCommit(flightsRid);
	await Bun.sleep(600);
	const after = (
		await request("/checks/reports/v2/latest?limit=100", [freshness])
	)[freshness].length;
	expect(after).toBe(Math.min(before + 1, 50));
});

test("creates, edits and removes check groups", async () => {
	const group = await call("POST", "/checkgroups", {
		checkGroupName: "flights health",
		description: "groups flights checks",
	});
	expect(group.status).toBe(200);
	const rid = group.body.rid as string;
	const check = `ri.data-health.main.check.freshness.master.${flightsRid}`;
	expect(
		(await call("POST", `/checkgroups/${rid}/add`, { checkRids: [check] }))
			.status,
	).toBe(200);
	expect(
		(await call("GET", `/checkgroups/${rid}/checks`)).body.map(
			(c: { checkRid: string }) => c.checkRid,
		),
	).toEqual([check]);
	expect(
		(await call("POST", "/checkgroups/bulk/get", [rid])).body[rid]
			.checkGroupName,
	).toBe("flights health");
	expect(
		(await call("GET", "/checkgroups/all")).body.map(
			(g: { rid: string }) => g.rid,
		),
	).toContain(rid);
	await call("POST", `/checkgroups/${rid}/remove`, { checkRids: [check] });
	expect((await call("GET", `/checkgroups/${rid}`)).body.checkRids).toEqual([]);
	await call("DELETE", `/checkgroups/${rid}`);
	expect((await call("GET", `/checkgroups/${rid}`)).status).toBe(404);
});

test("opens an issue for a failing check that asks for one", async () => {
	const created = await call("POST", "/checks/v2", {
		checkName: "freshness",
		participants: [
			{
				datasetRid: "ri.foundry.main.dataset.never-committed",
				branchId: "master",
				columnNames: [],
			},
		],
		issueConfiguration: { shouldCreateIssue: true },
	});
	const checkRid = created.body as string;
	await request("/evaluate", { checkRids: [checkRid] });
	const issues = await call("POST", "/checks/issues", [checkRid]);
	const issueRid = issues.body[checkRid] as string;
	expect(issueRid.startsWith("ri.issues.main.issue.")).toBe(true);
	const incidents = await call("POST", "/checks/state/batch/incidents", [
		checkRid,
	]);
	expect(incidents.body[checkRid].issueRid).toBe(issueRid);
	await call("DELETE", `/checks/v2/${checkRid}`);
});

test("delivers notifications for subscribed checks, check groups and monitoring views", async () => {
	const created = await call("POST", "/checks/v2", {
		checkName: "freshness",
		participants: [
			{
				datasetRid: "ri.foundry.main.dataset.missing-notified",
				branchId: "master",
				columnNames: [],
			},
		],
		validations: [
			{
				type: "transactionCommitted",
				transactionCommitted: { severity: "CRITICAL" },
			},
		],
	});
	const checkRid = created.body as string;
	await call("POST", `/notifications/subscribe/${checkRid}?severity=CRITICAL`);
	const subscribers = await request("/notifications/subscribed/users/v2", {
		checkRids: [checkRid],
		severity: "CRITICAL",
	});
	expect(
		subscribers.subscribedUsersAndGroups[checkRid].users.length,
	).toBeGreaterThan(0);

	const group = await call("POST", "/checkgroups", {
		checkGroupName: "notified group",
		checkRids: [checkRid],
	});
	const groupRid = group.body.rid as string;
	await call("POST", `/notifications/subscribe/checkgroup/${groupRid}`);
	expect(
		await request("/notifications/subscribed/checkgroup/permission", [
			groupRid,
		]),
	).toEqual([groupRid]);

	await request("/evaluate", { checkRids: [checkRid] });
	expect(
		listNotifications().some(
			(item) =>
				item.notification.type === "data-health:check-failed" &&
				(item.notification.arguments.check as { checkRid?: string } | undefined)
					?.checkRid === checkRid,
		),
	).toBe(true);
	expect(
		listNotifications().some(
			(item) =>
				item.notification.type === "data-health:check-group-failed" &&
				item.notification.arguments.checkGroupRid === groupRid,
		),
	).toBe(true);

	await call("POST", "/checks/state/snooze", {
		checksToSnooze: [checkRid],
		reason: "investigating",
	});
	expect(
		listNotifications().some(
			(item) =>
				item.notification.type === "data-health:check-status-changed" &&
				(item.notification.arguments.check as { checkRid?: string } | undefined)
					?.checkRid === checkRid &&
				(item.notification.arguments.change as { type?: string } | undefined)
					?.type === "check-snoozed",
		),
	).toBe(true);

	const view = await call("POST", "/monitoring/v2/views", {
		name: "notified view",
		parentFolderRid: "ri.compass.main.folder.proj-demo",
		checks: [],
	});
	const viewRid = view.body.monitoringViewRid as string;
	await call(
		"POST",
		`/monitoring/v2/monitoring-view/${viewRid}/severities/HIGH/actions/subscribe`,
	);
	const rules = await call(
		"PUT",
		`/monitoring/v2/monitoring-view/${viewRid}/rules`,
		{ requests: [rowCountRequest("alert below 1e9", "LESS_THAN", 1e9)] },
	);
	const ruleRid = rules.body.monitorRules[0].rid as string;
	expect(
		listNotifications().some(
			(item) =>
				item.notification.type === "data-health:monitor-status-changed" &&
				item.notification.safeArguments.monitoringViewRid === viewRid &&
				item.notification.safeArguments.monitorRuleRid === ruleRid,
		),
	).toBe(true);

	const resolvers = notificationResolvers(
		({ rid }) => byRid(rid),
		() => ({ id: "user-1" }),
	);
	const page = resolvers.notifications({
		filter: {
			types: [
				"HEALTH_CHECK_FAILED",
				"HEALTH_CHECK_STATUS_CHANGED",
				"HEALTH_CHECK_GROUP_FAILED",
				"HEALTH_CHECK_MONITOR_STATUS_CHANGED",
			],
		},
	});
	expect(page.values.length).toBeGreaterThanOrEqual(4);

	await call("DELETE", `/monitoring/v2/monitoring-view/${viewRid}/rules`, {
		monitorRuleRids: [ruleRid],
	});
	await call("DELETE", `/checkgroups/${groupRid}`);
	await call("DELETE", `/checks/v2/${checkRid}`);
});

test("creates and evaluates checks for marketplace-installed datasets", async () => {
	const installUrl = new URL(
		"http://localhost/marketplace/api/block-set-installation/install",
	);
	const installInput = {
		createNewInstallations: {
			one: {
				targetState: {
					targetVersion: {
						marketplaceRid:
							"ri.marketplace.main.marketplace.aipnow-reference-resources",
						blockSetVersionId: "flight-tracker-starter-1",
					},
				},
				targetLocation: {
					compass: {
						newProjectOrExistingFolder: {
							type: "newProject",
							newProject: { id: "p-health" },
						},
					},
				},
			},
		},
		createProjects: {
			"p-health": {
				namespaceRid: "ri.compass.main.folder.home",
				projectName: "Aviation Health Check Install",
			},
		},
	};
	const installResponse = await marketplaceInstall.handle({
		req: new Request(installUrl, {
			method: "POST",
			body: JSON.stringify(installInput),
		}),
		url: installUrl,
		path: installUrl.pathname,
		method: "POST",
		body: async () => installInput,
	});
	expect(installResponse?.status).toBe(200);
	const installation = installationsOf("flight-tracker-starter").at(-1);
	expect(installation).toBeDefined();
	const projectRid = installation?.projectRid ?? "";
	const installedDatasets = childrenOf(projectRid).filter(
		(resource) => resource.type === "dataset",
	);
	expect(installedDatasets.length).toBeGreaterThanOrEqual(2);

	for (const dataset of installedDatasets) {
		const initialChecks = await call("GET", `/checks/v2/${dataset.rid}/master`);
		expect(initialChecks.body.length).toBeGreaterThanOrEqual(2);
		const checkRids = initialChecks.body.map(
			(item: { checkRid: string }) => item.checkRid,
		);
		const latest = await request("/checks/reports/v2/latest", checkRids);
		for (const checkRid of checkRids) {
			expect(latest[checkRid][0].result.status).toBe("PASSED");
			expect(latest[checkRid][0].creationTime).toBeTruthy();
		}
	}

	const view = await call("POST", "/monitoring/v2/views", {
		name: "Installed project view",
		parentFolderRid: projectRid,
		checks: [],
	});
	const viewRid = view.body.monitoringViewRid as string;
	const createdRules = await call(
		"PUT",
		`/monitoring/v2/monitoring-view/${viewRid}/rules`,
		{
			requests: [
				{
					...rowCountRequest("installed row count", "LESS_THAN", 1),
					scope: {
						include: {
							type: "base",
							base: {
								type: "projectScope",
								projectScope: { projectRid },
							},
						},
						exclude: null,
						scopeSpecifiers: [
							{ key: "BRANCH_ID", value: "master", valueType: "STRING" },
						],
					},
				},
			],
		},
	);
	const rule = createdRules.body.monitorRules[0];
	expect(rule.monitorRuleRid).toBe(rule.rid);
	expect(rule.monitorName).toBe("installed row count");

	const templates = await request("/monitoring/v2/templates/latest", {
		rids: [rule.templateRid],
	});
	expect(templates.monitorTemplates[rule.templateRid].name).toBe("Row count");

	for (const dataset of installedDatasets) {
		const checks = await call("GET", `/checks/v2/${dataset.rid}/master`);
		expect(checks.body.length).toBeGreaterThanOrEqual(3);
		const rowCheck = checks.body.find(
			(item: { monitorRuleRid?: string }) => item.monitorRuleRid === rule.rid,
		);
		expect(rowCheck).toBeDefined();
		const latest = await request("/checks/reports/v2/latest", [
			rowCheck.checkRid,
		]);
		const report = latest[rowCheck.checkRid][0];
		expect(report.result.status).toBe("PASSED");
		expect(report.result.value.double).toBeGreaterThan(0);

		const byEvents = await request("/checks/reports/v2/events", {
			eventIds: [report.eventId],
		});
		expect(
			byEvents.checkReportByEventId[report.eventId].checkReportRid,
		).toBe(report.checkReportRid);
	}

	await call("DELETE", `/monitoring/v2/monitoring-view/${viewRid}/rules`, {
		monitorRuleRids: [rule.rid],
	});
});

test("supports check group settings, permissions, cron validation and monitoring view upgrade", async () => {
	const createdCheck = await call("POST", "/checks/v2", {
		checkName: "group-member-check",
		participants: [
			{
				datasetRid: "ri.foundry.main.dataset.flights",
				branchId: "master",
				columnNames: [],
			},
		],
		validations: [
			{
				type: "transactionCommitted",
				transactionCommitted: { severity: "MODERATE" },
			},
		],
	});
	const checkRid = createdCheck.body as string;

	const groupRes = await call("POST", "/checkgroups", {
		checkGroupName: "Ops Check Group",
		checkGroupIntent: "Monitor daily ops datasets",
		checks: [checkRid],
		notifyOnFailureOnly: true,
		notificationSchedule: { schedule: "0 0 9 ? * *", timeZone: "UTC" },
	});
	expect(groupRes.status).toBe(200);
	const groupRid = groupRes.body.rid as string;
	expect(groupRes.body.checkGroupName).toBe("Ops Check Group");
	expect(groupRes.body.checkGroupIntent).toBe("Monitor daily ops datasets");
	expect(groupRes.body.notifyOnFailureOnly).toBe(true);
	expect(groupRes.body.notificationSchedule).toEqual({
		schedule: "0 0 9 ? * *",
		timeZone: "UTC",
	});

	const batchChecks = await call("PUT", "/checks/v2/bulk/get", [checkRid]);
	expect(batchChecks.body[checkRid].groups).toContain(groupRid);

	const hasManage = await call(
		"GET",
		"/checks/v2/ri.foundry.main.dataset.flights/hasManageCheckPermission",
	);
	expect(hasManage.body).toBe(true);
	const filteredManage = await call(
		"PUT",
		"/checks/v2/batch/filterByManageCheck",
		["ri.foundry.main.dataset.flights"],
	);
	expect(filteredManage.body).toEqual(["ri.foundry.main.dataset.flights"]);

	const permBatch = await request("/checkgroups/permission", {
		checkGroupRids: [groupRid],
		operation: "MANAGE",
	});
	expect(permBatch).toEqual({
		checkGroupRidsToPermission: { [groupRid]: "MANAGE" },
	});

	const permUsers = await call("GET", `/checkgroups/${groupRid}/permission/users`);
	expect(Array.isArray(permUsers.body.usersPermission)).toBe(true);
	expect(permUsers.body.usersPermission.length).toBeGreaterThan(0);

	const setPerm = await call(
		"POST",
		`/checkgroups/${groupRid}/permission/set`,
		{
			usersToSetPermission: [
				{
					checkGroupPermission: "MANAGE",
					allowedUsers: ["user-1"],
					allowedGroups: [],
				},
				{
					checkGroupPermission: "EDIT",
					allowedUsers: ["user-2"],
					allowedGroups: [],
				},
			],
			usersToRevokePermission: { users: [], groups: [] },
		},
	);
	expect(setPerm.status).toBe(200);
	const updatedPermUsers = await call(
		"GET",
		`/checkgroups/${groupRid}/permission/users`,
	);
	expect(updatedPermUsers.body.usersPermission).toEqual([
		{
			checkGroupPermission: "EDIT",
			allowedUsers: ["user-2"],
			allowedGroups: [],
		},
		{
			checkGroupPermission: "MANAGE",
			allowedUsers: expect.arrayContaining(["user-1"]),
			allowedGroups: [],
		},
	]);

	const cronValid = await call(
		"GET",
		"/cron/validate?schedule=0%200%209%20%3F%20*%20*",
	);
	expect(cronValid.body.type).toBe("success");
	expect(cronValid.body.success.nextRunTimes.length).toBe(5);
	const nextRuns = await request("/cron/getNextRunTimes", {
		schedule: "0 0 9 ? * *",
		timeZone: "UTC",
	});
	expect(nextRuns.type).toBe("success");
	expect(nextRuns.success.nextRunTimes.length).toBe(5);

	const updatedGroup = await call("POST", `/checkgroups/${groupRid}`, {
		checkGroupName: "Ops Check Group Renamed",
		checkGroupIntent: "Updated description",
		notifyOnFailureOnly: false,
		notificationSchedule: { schedule: null, timeZone: "UTC" },
		checks: [checkRid],
	});
	expect(updatedGroup.body.checkGroupName).toBe("Ops Check Group Renamed");
	expect(updatedGroup.body.checkGroupIntent).toBe("Updated description");
	expect(updatedGroup.body.notifyOnFailureOnly).toBe(false);

	const upgraded = await request(
		`/monitoring/v2/check-groups/${groupRid}/upgrade`,
		{ parentFolderRid: "ri.compass.main.folder.proj-demo" },
	);
	expect(
		(upgraded.monitoringViewRid as string).startsWith(
			"ri.data-health.main.monitoring-view.",
		),
	).toBe(true);

	await call("DELETE", `/checkgroups/${groupRid}`);
	await call("DELETE", `/checks/v2/${checkRid}`);
});

