import { expect, test } from "bun:test";
import { me } from "../lib/store";
import issues from "../services/issues";
import jobTracker from "../services/job-tracker";
import multipass from "../services/multipass";
import phonograph2 from "../services/phonograph2";
import provenance from "../services/provenance";
import sohoService from "../services/soho-service";
import sparkReporter from "../services/spark-reporter";

const post = async (
	service: typeof jobTracker,
	path: string,
	body: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path: url.pathname,
		url,
		req: new Request(url, { method: "POST" }),
		method: "POST",
		body: async () => body,
	});
	if (!response) throw new Error(`Unhandled route ${path}`);
	return response.json();
};

test("build summary lists builds for the schedule metrics page", async () => {
	const summary = await post(jobTracker, "/job-tracker/api/builds/summary", {
		buildFilter: { buildIds: ["ri.foundry.main.build.flights-seed"] },
	});
	expect(summary.builds).toHaveLength(1);
	expect(summary.builds[0].buildId).toBe("ri.foundry.main.build.flights-seed");
});

test("bucketed job stats count jobs per output dataset", async () => {
	const stats = await post(jobTracker, "/job-tracker/api/metrics/jobs", {
		jobFilter: { statuses: ["SUCCEEDED"], buildIds: [] },
		bucket: { outputDatasetBucket: {}, type: "outputDatasetBucket" },
	});
	expect(stats.stats["ri.foundry.main.dataset.flights"].total).toBeGreaterThan(
		0,
	);
	const failed = await post(jobTracker, "/job-tracker/api/metrics/jobs", {
		jobFilter: {
			statuses: ["FAILED"],
			buildIds: ["ri.foundry.main.build.flights-seed"],
		},
	});
	expect(failed).toEqual({ stats: {} });
});

test("spark reporter answers the batch resources lookup", async () => {
	expect(
		await post(
			sparkReporter as unknown as typeof jobTracker,
			"/spark-reporter/api/resources/batch",
			["ri.foundry.main.job.x"],
		),
	).toEqual({});
});

test("multipass GET /groups/{userId} resolves user principals without 404", async () => {
	const url = new URL(`http://localhost/multipass/api/groups/${me.id}`);
	const response = await multipass.handle({
		path: url.pathname,
		url,
		req: new Request(url),
		method: "GET",
		body: async () => undefined,
	});
	expect(response?.status).toBe(200);
	const body = (await response?.json()) as { id: string; name: string };
	expect(body.id).toBe(me.id);
	expect(body.name).toBe(me.displayName);
});

test("soho-service batch-get returns projectionsByDataset entries", async () => {
	const result = await post(
		sohoService as unknown as typeof jobTracker,
		"/soho-service/api/noho/projections/batch-get",
		{ datasetRids: ["ri.foundry.main.dataset.products"] },
	);
	expect(result.projectionsByDataset).toEqual({
		"ri.foundry.main.dataset.products": { projections: [] },
	});
});

test("provenance batch dependencies and registration round-trip", async () => {
	const registerUrl = new URL(
		"http://localhost/provenance/api/provenance/dependencies/register",
	);
	const registerRes = await provenance.handle({
		path: registerUrl.pathname,
		url: registerUrl,
		req: new Request(registerUrl, { method: "POST" }),
		method: "POST",
		body: async () => ({
			resourceId: "ri.foundry-catalog.main.transaction.products-1",
			dependencies: [
				{
					resourceId: "ri.foundry.main.dataset.orders",
					assumedMarkingIds: [],
					dependencyType: "SECURED",
				},
			],
		}),
	});
	expect(registerRes?.status).toBe(204);

	const batch = await post(
		provenance as unknown as typeof jobTracker,
		"/provenance/api/provenance/batch/dependencies",
		[
			"ri.foundry-catalog.main.transaction.products-1",
			"ri.foundry-catalog.main.transaction.orders-1",
		],
	);
	expect(batch["ri.foundry-catalog.main.transaction.products-1"]).toEqual({
		resourceId: "ri.foundry-catalog.main.transaction.products-1",
		dependencies: [
			{
				resourceId: "ri.foundry.main.dataset.orders",
				assumedMarkingIds: [],
				dependencyType: "SECURED",
			},
		],
	});
	expect(batch["ri.foundry-catalog.main.transaction.orders-1"]).toBeUndefined();
});

test("phonograph2 bulk reindexJob and registry dataset lookups return table metadata", async () => {
	const bulkDatasets = await post(
		phonograph2 as unknown as typeof jobTracker,
		"/phonograph2/api/registry/bulk/datasets",
		[{ datasetRid: "ri.foundry.main.dataset.flights", branchId: "master" }],
	);
	expect(bulkDatasets).toEqual([
		{
			datasetRid: "ri.foundry.main.dataset.flights",
			branchId: "master",
			tableRid: "ri.phonograph2-objects.main.table.flights",
		},
	]);

	const reindex = await post(
		phonograph2 as unknown as typeof jobTracker,
		"/phonograph2/api/reindexJob/bulk/tables",
		["ri.phonograph2-objects.main.table.flights"],
	);
	const info = reindex["ri.phonograph2-objects.main.table.flights"];
	expect(info.status).toBe("READY");
	expect(info.mostRecentlyStartedReindexJob.status).toBe("SUCCEEDED");
	expect(info.mostRecentSuccessfulReindexJob.status).toBe("SUCCEEDED");
});

test("issues v2 search returns hits and open issue aggregations for Monocle", async () => {
	const search = await post(
		issues as unknown as typeof jobTracker,
		"/issues/api/search/issues/v2/search",
		{
			count: 20,
			from: 0,
			filters: [
				{
					type: "targetRid",
					targetRid: { targetRids: ["ri.foundry.main.dataset.flights"] },
				},
				{
					type: "status",
					status: { type: "exclude", exclude: ["CLOSED"] },
				},
			],
			aggregations: {
				"ri.foundry.main.dataset.flights": {
					filters: [
						{
							type: "targetRid",
							targetRid: { targetRids: ["ri.foundry.main.dataset.flights"] },
						},
					],
				},
				"ri.foundry.main.dataset.products": {
					filters: [
						{
							type: "targetRid",
							targetRid: { targetRids: ["ri.foundry.main.dataset.products"] },
						},
					],
				},
			},
		},
	);
	expect(search.total).toBeGreaterThanOrEqual(1);
	expect(search.hits.length).toBeGreaterThanOrEqual(1);
	expect(search.hits[0].value.metadata).toEqual({
		type: "data",
		data: {
			dataLocator: {
				datasetRid: "ri.foundry.main.dataset.flights",
				branchId: "master",
			},
		},
	});
	expect(search.aggregations["ri.foundry.main.dataset.flights"].value).toBe(
		search.total,
	);
	expect(search.aggregations["ri.foundry.main.dataset.products"].value).toBe(0);
});


