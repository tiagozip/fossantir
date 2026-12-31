import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { me } from "../lib/store";
import dataHealth from "../services/data-health";
import gateway from "../services/graphql-gateway";
import scheduler, { searchSchedules } from "../services/scheduler";

registerExtraSeed();

const call = async (path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const method = body === undefined ? "GET" : "POST";
	const req = new Request(url, { method });
	const service = path.startsWith("/scheduler/") ? scheduler : gateway;
	const response = await service.handle({
		path: url.pathname,
		url,
		req,
		method,
		body: async () => body,
	});
	expect(response).toBeDefined();
	if (!response) throw new Error(`Unhandled route ${path}`);
	return response;
};

const rid = "ri.scheduler.main.schedule.demo-orders";

const dataHealthCall = async (
	method: string,
	path: string,
	input?: unknown,
) => {
	const url = new URL(`http://localhost/data-health/api${path}`);
	const response = await dataHealth.handle({
		path: url.pathname,
		url,
		req: new Request(url, { method }),
		method,
		body: async () => input,
	});
	if (!response) throw new Error(`Unhandled route ${path}`);
	return response.json();
};

test("scheduler resolves the client list query with trigger and dataset fragments", async () => {
	const response = await call("/graphql-gateway/api/bulk", {
		requests: [
			{
				name: "GetSchedulesQuery",
				variables: {
					pageSize: 10,
					numRuns: 10,
					filter: { userIds: [me.id] },
					filterType: "OR",
				},
			},
		],
	});
	const payload = JSON.parse((await response.text()).slice(5).trim());
	const page = payload.data.schedules;
	expect(page.totalNumberOfResultsV2).toBe(2);
	expect(page.nextPageToken).toBeNull();
	expect(page.values[0].latestVersion.trigger.time.timeZone).toBe("UTC");
	expect(
		page.values[0].latestVersion.action.jobSpecSelections[0].resourceV2.resource
			.rid,
	).toBe("ri.foundry.main.dataset.orders");
});

test("scheduler applies union and intersection filters plus post filters", () => {
	const filter = {
		userIds: ["someone-else"],
		buildDatasets: [
			{ datasetRid: "ri.foundry.main.dataset.orders", branchName: "master" },
		],
	};
	expect(searchSchedules({ filter, filterType: "OR" }).values).toHaveLength(1);
	expect(searchSchedules({ filter, filterType: "AND" }).values).toHaveLength(0);
	expect(
		searchSchedules({ postFilter: { nameOrRid: "missing" } }).values,
	).toHaveLength(0);
	expect(
		searchSchedules({ postFilter: { tokenMode: "SCOPED_TOKEN" } }).values,
	).toHaveLength(0);
	expect(
		searchSchedules({
			postFilter: { tokenMode: "USER_TOKEN", nameOrRid: "ORDERS" },
		}).values,
	).toHaveLength(1);
	expect(
		searchSchedules({ filter: { affectedProjects: ["unknown"] } }).values,
	).toHaveLength(0);
});

test("scheduler run records a completed build and surfaces it in run history", async () => {
	expect(
		await (await call(`/scheduler/api/scheduler/runs/${rid}`)).json(),
	).toEqual({ runs: [], nextPageToken: null });
	const run = await (
		await call(`/scheduler/api/scheduler/schedules/${rid}/run`, {})
	).json();
	expect(run.result.__typename).toBe("ScheduleRunResult_Succeeded");
	expect(run.result.build.status).toBe("SUCCEEDED");
	const history = await (
		await call(`/scheduler/api/scheduler/runs/${rid}`)
	).json();
	expect(history.runs.map((item: { rid: string }) => item.rid)).toEqual([
		run.rid,
	]);
	expect(
		searchSchedules({}).values[0].recentRuns.map(
			(item: { rid: string }) => item.rid,
		),
	).toEqual([run.rid]);
	expect(
		(await call("/scheduler/api/scheduler/schedules/missing")).status,
	).toBe(404);
});

test("scheduler pause mutations update REST and GraphQL atomically", async () => {
	expect(
		(await call("/scheduler/api/scheduler/enable-schedules", [rid, "missing"]))
			.status,
	).toBe(404);
	expect(searchSchedules({}).values[0].enabled).toBe(false);
	await call("/scheduler/api/scheduler/enable-schedules", [rid]);
	expect(
		(await (await call(`/scheduler/api/scheduler/schedules/${rid}`)).json())
			.enabled,
	).toBe(true);
	expect(
		searchSchedules({ postFilter: { enabled: false } }).values,
	).toHaveLength(0);
	await call("/scheduler/api/scheduler/disable-schedules", [rid]);
	const schedule = await (
		await call(`/scheduler/api/scheduler/schedules/${rid}`)
	).json();
	expect(schedule.enabled).toBe(false);
	expect(schedule.action.runBuild.branchFallbacks).toEqual([]);
});

test("scheduler returns recorded run attribution for scheduled builds and omits unscheduled builds", async () => {
	const response = await call(
		"/scheduler/api/scheduler/get-schedule-runs-by-result",
		[
			"ri.foundry.main.build.products-seed",
			"ri.foundry.main.build.orders-seed",
			"ri.foundry.main.build.flights-seed",
			"ri.foundry.main.build.unknown",
		],
	);
	expect(await response.json()).toEqual({
		"ri.foundry.main.build.products-seed": {
			scheduleRid: "ri.scheduler.main.schedule.demo-products",
			scheduleVersionRid: "ri.scheduler.main.schedule-version.demo-products-v1",
		},
	});
	expect(
		await (
			await call("/scheduler/api/scheduler/get-schedule-runs-by-result", "x")
		).json(),
	).toEqual({});

	const overview = await call("/graphql-gateway/api/bulk", {
		requests: [
			{
				name: "OverviewPageQuery",
				variables: {
					pageSize: 30,
					filter: [],
					sortType: "BY_STARTED_TIME",
					sortDirection: "DESCENDING",
				},
			},
		],
	});
	const builds = JSON.parse((await overview.text()).slice(5).trim()).data
		.buildsV2.values as Array<{
		rid: string;
		scheduleRun: unknown;
	}>;
	const productsBuild = builds.find(
		(b) => b.rid === "ri.foundry.main.build.products-seed",
	);
	expect(productsBuild?.scheduleRun).toMatchObject({
		_id: "ri.scheduler.main.run.demo-products-seed",
		scheduleVersion: {
			_id: "ri.scheduler.main.schedule-version.demo-products-v1",
			schedule: {
				rid: "ri.scheduler.main.schedule.demo-products",
				name: "Products daily refresh",
			},
		},
	});
	const flightsBuild = builds.find(
		(b) => b.rid === "ri.foundry.main.build.flights-seed",
	);
	expect(flightsBuild?.scheduleRun).toBeNull();
});

const ordersRid = "ri.foundry.main.dataset.orders";

const bulk = async (name: string, variables: Record<string, unknown>) => {
	const response = await call("/graphql-gateway/api/bulk", {
		requests: [{ name, variables }],
	});
	return JSON.parse((await response.text()).slice(5).trim());
};

test("schedule health checks and monitor rules resolve from data health", async () => {
	const empty = await bulk("ScheduleHealthChecksQuery", { rid });
	expect(empty.data.schedule.healthChecks).toEqual([]);

	const checkRid = await dataHealthCall("POST", "/checks/v2", {
		checkName: "freshness",
		displayName: "Orders freshness",
		participants: [
			{ datasetRid: ordersRid, branchId: "master", columnNames: [] },
		],
		schedule: { scheduleRid: rid },
	});
	const checks = await bulk("ScheduleHealthChecksQuery", { rid });
	const [check] = checks.data.schedule.healthChecks;
	expect(check.rid).toBe(checkRid);
	expect(check.info.displayName).toBe("Orders freshness");
	expect(check.reports.length).toBeGreaterThan(0);
	expect(check.configuration.schedule).not.toBeNull();

	const view = await dataHealthCall("POST", "/monitoring/v2/views", {
		name: "orders monitors",
		parentFolderRid: "ri.compass.main.folder.proj-demo",
		checks: [],
	});
	const created = await dataHealthCall(
		"PUT",
		`/monitoring/v2/monitoring-view/${view.monitoringViewRid}/rules`,
		{
			requests: [
				{
					monitorName: "orders rows",
					monitorDescription: "",
					templateRid: "ri.data-health.main.monitor-template.dataset-row-count",
					templateVersion: 1,
					targetType: "DATASET",
					scope: {
						include: {
							base: {
								singleTargetScope: {
									target: { rid: ordersRid, type: "DATASET" },
									type: "singleTargetScope",
								},
								type: "base",
							},
							type: "base",
						},
						scopeSpecifiers: [{ key: "BRANCH_ID", value: "master" }],
					},
					condition: {
						condition: {
							thresholds: { HIGH: { double: 1e12, type: "double" } },
							comparator: "GREATER_THAN",
						},
						type: "condition",
					},
				},
			],
		},
	);
	const rules = await bulk("ScheduleMonitorRulesQuery", {
		rid,
		branchName: "master",
	});
	const [rule] = rules.data.schedule.monitorRules;
	expect(rule.rid).toBe(created.monitorRules[0].rid);
	expect(rule.name).toBe("orders rows");
	expect(rule.monitoringView.rid).toBe(view.monitoringViewRid);
	expect(rule.targetHistoryReports.values[0].status.__typename).toBe(
		"MonitorStatusV2_Passing",
	);
	const other = await bulk("ScheduleMonitorRulesQuery", {
		rid: "ri.scheduler.main.schedule.demo-products",
		branchName: "master",
	});
	expect(other.data.schedule.monitorRules).toEqual([]);
});

test("scheduler resolves hash-only requests and deletes selected schedules", async () => {
	const response = await call("/graphql-gateway/api/bulk", {
		requests: [
			{
				hash: "41f533dad7071fe02501379d5d7ad262759f8654e70ca2751f79ca28badc896d",
				variables: { pageSize: 10 },
			},
		],
	});
	expect(
		JSON.parse((await response.text()).slice(5).trim()).data.schedules.values,
	).toHaveLength(2);
	await call("/scheduler/api/scheduler/delete-schedules", [rid]);
	expect(searchSchedules({}).values.map((s) => s.rid)).toEqual([
		"ri.scheduler.main.schedule.demo-products",
	]);
	expect((await call(`/scheduler/api/scheduler/schedules/${rid}`)).status).toBe(
		404,
	);
});
