import { expect, test } from "bun:test";
import { completeField } from "../lib/gql-synth";
import { me, transactions } from "../lib/store";
import type { Service } from "../router";
import build2, { startRun } from "../services/build2";
import foundryCatalog from "../services/foundry-catalog";
import graphql from "../services/graphql-gateway";
import jobTracker from "../services/job-tracker";

const request = async (
	service: Service,
	path: string,
	payload?: unknown,
	methodOverride?: string,
) => {
	const url = new URL(path, "http://localhost:5219");
	const method = methodOverride ?? (payload === undefined ? "GET" : "POST");
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled request: ${path}`);
	return response;
};

const overview = async (variables: Record<string, unknown>) => {
	const response = await request(graphql, "/graphql-gateway/api/bulk", {
		requests: [
			{
				hash: "ae0408443199d92eda306b64f973544fdaa5334f579d50095afb3146bc023cd0",
				name: "OverviewPageQuery",
				variables: {
					pageSize: 30,
					filter: [],
					sortType: "BY_STARTED_TIME",
					sortDirection: "DESCENDING",
					...variables,
				},
			},
		],
	});
	return JSON.parse((await response.text()).trim().slice(5)).data.buildsV2;
};

test("jobs types reflect stored transactions and transforms reflect tracked runs", async () => {
	const jobTypes = await (await request(jobTracker, "/job-tracker/api/jobs/allJobTypes")).json();
	expect(jobTypes).toContain("SNAPSHOT");
	const transaction = {
		rid: `ri.foundry.main.transaction.${crypto.randomUUID()}`,
		datasetRid: "ri.foundry.main.dataset.flights",
		branchId: "master",
		status: "COMMITTED" as const,
		type: "DELETE" as const,
		startedAt: new Date().toISOString(),
	};
	transactions.push(transaction);
	try {
		const changed = await (await request(jobTracker, "/job-tracker/api/jobs/allJobTypes")).json();
		expect(changed).toContain("DELETE");
		const transformTypes = await (await request(jobTracker, "/job-tracker/api/jobs/allTransformTypes")).json();
		expect(transformTypes).toContain("SNAPSHOT");
	} finally {
		transactions.splice(transactions.indexOf(transaction), 1);
	}
});

test("build overview supplies dataset outputs, users, and explicit absent schedules", async () => {
	const page = await overview({ filter: [{ userIds: [me.id] }] });
	expect(page.values.length).toBeGreaterThanOrEqual(2);
	const build = page.values.find(
		(value: { rid: string }) =>
			value.rid === "ri.foundry.main.build.flights-seed",
	);
	expect(build.status).toBe("SUCCEEDED");
	expect(build.outputs.values[0].resource.name).toBe("flights");
	expect(build.outputs.values[0].resource.statusInfo.__typename).toBe(
		"PromotedResourceStatus",
	);
	expect(build.outputs.values[0].branch.name).toBe("master");
	expect(build.outputs.values[0].branch.resourceType.iconName).toBe("git-branch");
	expect(build.jobs[0].jobSpec.workerDetails.__typename).toBe(
		"AuthoringWorkerDetails",
	);
	expect(build.jobs[0].jobSpec.workerDetails.sync.outputRid).toBe(
		"ri.foundry.main.dataset.flights",
	);
	expect(
		build.jobs[0].jobSpec.workerDetails.sync.datasetBranch.dataset.metadata
			.statusInfo.__typename,
	).toBe("PromotedResourceStatus");
	expect(build.started.user.id).toBe(me.id);
	expect(build.scheduleRun).toBeNull();
});

test("build filters exclude unmatched statuses, branches, users, dates and resources", async () => {
	for (const filter of [
		{ buildStatuses: ["RUNNING"] },
		{ excludedBranches: ["master"] },
		{ userIds: ["missing-user"] },
		{ minStartTime: "2100-01-01T00:00:00Z" },
		{ maxFinishTime: "2000-01-01T00:00:00Z" },
		{ outputRids: ["missing-dataset"] },
		{ excludedJobTypes: ["SNAPSHOT"] },
	])
		expect((await overview({ filter: [filter] })).values).toEqual([]);
	const page = await overview({
		filter: [{ jobOutputRids: ["ri.foundry.main.dataset.flights"] }],
	});
	expect(page.values.map((value: { rid: string }) => value.rid)).toEqual([
		"ri.foundry.main.build.flights-seed",
	]);
});

test("build pagination has stable distinct pages and reversible ordering", async () => {
	const first = await overview({ pageSize: 1 });
	const second = await overview({
		pageSize: 1,
		pageToken: first.nextPageToken,
	});
	expect(first.nextPageToken).not.toBeNull();
	expect(first.values[0].rid).not.toBe(second.values[0].rid);
	const ascending = await overview({ sortDirection: "ASCENDING" });
	const descending = await overview({ sortDirection: "DESCENDING" });
	expect(ascending.values.map((value: { rid: string }) => value.rid)).toEqual(
		descending.values.map((value: { rid: string }) => value.rid).reverse(),
	);
});

test("build details and attempts contain the arrays consumed by the table and graph", async () => {
	const response = await request(
		jobTracker,
		"/job-tracker/api/builds/ri.foundry.main.build.flights-seed",
	);
	const build = await response.json();
	expect(build.jobs[0].outputDatasets[0].securedProperties.name).toBe(
		"flights",
	);
	expect(build.jobs[0].outputTransactions[0].transactionRid).toBe(
		"ri.foundry-catalog.main.transaction.flights-1",
	);
	const stats = await request(
		jobTracker,
		"/job-tracker/api/stats/builds/ri.foundry.main.build.flights-seed",
	);
	expect(
		(await stats.json()).jobStats[build.jobs[0].jobSpecId].typicalDuration,
	).toBeGreaterThan(0);
	const attempts = await request(build2, "/build2/api/info/jobs3/runs", [
		build.jobs[0].jobId,
	]);
	const attemptStages = (await attempts.json())[build.jobs[0].jobId][0].stages;
	expect(attemptStages.map((s: { status: { name: string } }) => s.status.name)).toEqual([
		"QUEUED",
		"INITIALIZING_MODULE",
		"RUNNING",
		"COMMITTING_TRANSACTIONS",
	]);
	const jobSpecRes = await request(graphql, "/graphql-gateway/api/bulk", {
		requests: [
			{
				hash: "714a15d03238964c812dcd7584536d009fd7ab4ee9970cf9ed8bc3f2679d73b4",
				name: "JobSpecQuery",
				variables: { jobRid: build.jobs[0].jobId },
			},
		],
	});
	const jobSpecData = JSON.parse((await jobSpecRes.text()).trim().slice(5)).data
		.job.jobSpec;
	expect(jobSpecData.workerDetails.file.path).toBe("transforms/flights.py");
	expect(jobSpecData.workerDetails.file.repository.rid).toBe(
		"ri.stemma.main.repository.flights-transforms",
	);
	const spec = await request(
		build2,
		`/build2/api/jobspecs/get-historical-jobspec/${encodeURIComponent(build.jobs[0].jobSpecId)}`,
	);
	expect((await spec.json()).workerType).toBe("SNAPSHOT");
	const missing = await request(
		build2,
		"/build2/api/jobspecs/get-historical-jobspec/missing",
	);
	expect(missing.status).toBe(404);
});

test("driverLog streams log content and supports byte ranges and catalog file listing", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const transactionRid = "ri.foundry-catalog.main.transaction.flights-1";
	const filesRes = await request(
		foundryCatalog,
		`/foundry-catalog/api/catalog/datasets/${encodeURIComponent(datasetRid)}/transactions/${encodeURIComponent(transactionRid)}/files/paged2?pageSize=100&logicalPath=${encodeURIComponent(`_/_logs/_${transactionRid}/`)}&excludeHiddenFiles=false`,
	);
	const filesPage = await filesRes.json();
	expect(filesPage.values.length).toBeGreaterThanOrEqual(1);
	expect(filesPage.values[0].logicalPath).toBe(
		`_/_logs/_${transactionRid}/driver/_driver.log`,
	);
	expect(filesPage.values[0].fileMetadata.length).toBeGreaterThan(0);

	const fullRes = await request(jobTracker, "/job-tracker/api/jobs/driverLog", {
		datasetRid,
		transactionRid,
		logType: "DRIVER",
	});
	expect(fullRes.headers.get("content-type")).toBe("application/octet-stream");
	const fullText = await fullRes.text();
	expect(fullText).toContain("SparkDriver");
	expect(fullText).toContain("flights");

	const sliceRes = await request(
		jobTracker,
		"/job-tracker/api/jobs/driverLog",
		{
			datasetRid,
			transactionRid,
			fileRange: { min: 0, max: 19 },
			logType: "DRIVER",
		},
	);
	expect(await sliceRes.text()).toBe(fullText.slice(0, 20));
});

test("stats endpoints return build and job durations and data points", async () => {
	const buildId = "ri.foundry.main.build.flights-seed";
	const jobId = "ri.foundry.main.job.flights-seed";
	const specId = `${jobId}:spec`;

	const buildRes = await request(
		jobTracker,
		`/job-tracker/api/stats/builds/${encodeURIComponent(buildId)}?maxDataPoints=10`,
	);
	const buildStats = await buildRes.json();
	expect(buildStats.estimatedDuration).toBeGreaterThan(0);
	expect(buildStats.dataPoints.length).toBeGreaterThan(0);
	expect(buildStats.jobStats[specId].typicalDuration).toBeGreaterThan(0);

	const jobRes = await request(
		jobTracker,
		`/job-tracker/api/stats/jobs/${encodeURIComponent(jobId)}?maxDataPoints=10`,
	);
	const jobStats = await jobRes.json();
	expect(jobStats.typicalDuration).toBeGreaterThan(0);
	expect(jobStats.dataPoints.length).toBeGreaterThan(0);

	const batchRes = await request(
		jobTracker,
		"/job-tracker/api/stats/jobs?maxDataPoints=10",
		[specId],
	);
	const batchStats = await batchRes.json();
	expect(batchStats.jobStats[specId].typicalDuration).toBeGreaterThan(0);
});

test("input-resource filters match seed builds and seed reports can be rerun and canceled", async () => {
	const inputPage = await overview({
		filter: [{ buildInputRids: ["ri.foundry.main.dataset.airports"] }],
	});
	expect(
		inputPage.values.map((value: { rid: string }) => value.rid),
	).toContain("ri.foundry.main.build.flights-seed");

	const restBuildsRes = await request(
		jobTracker,
		"/job-tracker/api/builds",
		{
			buildFilter: {
				inputDatasetRids: ["ri.foundry.main.dataset.airports"],
			},
		},
	);
	const restBuilds = await restBuildsRes.json();
	expect(
		restBuilds.buildDetails.map((b: { buildId: string }) => b.buildId),
	).toContain("ri.foundry.main.build.flights-seed");

	const buildRes = await request(graphql, "/graphql-gateway/api/bulk", {
		requests: [
			{
				hash: "948e005bdf4a9700f31cf1ff8ce7c4dcdb67819efacfcb83d18a10ea15b5b446",
				name: "BuildReportPermissionsQuery",
				variables: { buildRid: "ri.foundry.main.build.flights-seed" },
			},
		],
	});
	const buildData = JSON.parse((await buildRes.text()).trim().slice(5)).data
		.build;
	expect(buildData.permissions).toMatchObject({
		canCancel: true,
		canRerun: true,
	});

	const rerunRes = await request(build2, "/build2/api/manager/rerun-build", {
		buildId: "ri.foundry.main.build.flights-seed",
		excludeSucceededJobs: false,
	});
	const rerunBody = await rerunRes.json();
	expect(rerunBody.buildRid).toStartWith("ri.foundry.main.build.flights-");

	const rerunDetailRes = await request(
		jobTracker,
		`/job-tracker/api/builds/${encodeURIComponent(rerunBody.buildRid)}`,
	);
	const rerunDetail = await rerunDetailRes.json();
	expect(rerunDetail.datasetRids).toEqual(["ri.foundry.main.dataset.flights"]);

	const cancelUrl = `http://localhost/build2/api/manager/builds/${encodeURIComponent(rerunBody.buildRid)}`;
	await build2.handle({
		req: new Request(cancelUrl, { method: "DELETE" }),
		url: new URL(cancelUrl),
		path: `/build2/api/manager/builds/${encodeURIComponent(rerunBody.buildRid)}`,
		method: "DELETE",
		body: async () => undefined,
	});

	const afterCancelRes = await request(
		jobTracker,
		`/job-tracker/api/builds/${encodeURIComponent(rerunBody.buildRid)}`,
	);
	expect((await afterCancelRes.json()).buildStatus).toBe("CANCELED");
});

test("GraphQL completion preserves null relationships while filling missing selections", () => {
	const result = completeField(
		{
			name: "build",
			alias: "",
			selections: [
				{
					name: "scheduleRun",
					alias: "",
					selections: [{ name: "rid", alias: "" }],
				},
			],
		},
		{ scheduleRun: null },
	);
	expect(result).toMatchObject({ scheduleRun: null });
});

test("object selector preview uses this app's complete persisted document", async () => {
	const response = await request(graphql, "/graphql-gateway/api/bulk", {
		requests: [
			{
				hash: "cc1596a89adecebfd691c14d9d9094f509712fe32ddda4ee8cc88b9fa60350a5",
				name: "LoadPreview",
				variables: { rid: "ri.ontology.main.object-type.flights" },
			},
		],
	});
	const data = JSON.parse((await response.text()).trim().slice(5)).data;
	expect(data.objectType.latest.iconV2.color).toBeString();
	expect(data.objectType.latest.iconV2.locator).toBeString();
});

test("builds without a pipeline transaction still list and stream driver logs", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const run = await startRun(datasetRid, "master");
	expect(run.status).toBe("SUCCEEDED");
	expect(run.transactionRid).toBeUndefined();
	const detail = await (
		await request(jobTracker, `/job-tracker/api/builds/${run.buildRid}`)
	).json();
	const transactionRid = detail.jobs[0].outputTransactions[0].transactionRid;
	expect(transactionRid).toBe("ri.foundry-catalog.main.transaction.flights-1");
	const files = await (
		await request(
			foundryCatalog,
			`/foundry-catalog/api/catalog/datasets/${datasetRid}/transactions/${transactionRid}/files/paged2?pageSize=100&logicalPath=${encodeURIComponent(`_/_logs/_${transactionRid}/`)}`,
		)
	).json();
	expect(files.values[0].logicalPath).toBe(
		`_/_logs/_${transactionRid}/driver/_driver.log`,
	);
	const log = await request(jobTracker, "/job-tracker/api/jobs/driverLog", {
		datasetRid,
		transactionRid,
		logType: "DRIVER",
	});
	expect(await log.text()).toContain("SparkDriver");
});
