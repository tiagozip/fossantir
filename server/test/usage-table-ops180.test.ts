import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { type BuildRun, buildRuns } from "../lib/build-runs";
import { type DataFile, files, type Resource, resources } from "../lib/store";
import usage from "../services/usage-aggregator";

const enrollment = `ri.billing.enrollment.${crypto.randomUUID()}`;
const project = `ri.compass.main.folder.${crypto.randomUUID()}`;
const otherProject = `${project}-other`;
const large = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
const small = `${large}-small`;
const outside = `${large}-outside`;
const day = new Date().toISOString().slice(0, 10);
const midnight = `${day}T00:00:00.000Z`;
const fixtureResources: Resource[] = [];
const fixtureRuns: BuildRun[] = [];
const fixtureFiles: DataFile[] = [];

const resource = (rid: string, type: Resource["type"], parent: string | null): Resource => ({
	rid, type, parent, name: rid, createdBy: "test", createdAt: midnight, updatedAt: midnight,
});

beforeAll(async () => {
	await kvSet("usage-aggregator:billing-metadata", enrollment, {
		invoiceConfiguration: { currency: "EUR", unitPrices: { FOUNDRY_COMPUTE: 0.25 } },
		invoiceConfig: { currencyConfig: { type: "ubp", ubp: { currency: "EUR" } } },
		invoicedDimensions: ["FOUNDRY_COMPUTE", "FOUNDRY_STORAGE"],
		startInclusive: midnight, endExclusive: "2099-01-01T00:00:00.000Z", lastUpdated: midnight,
	});
	fixtureResources.push(resource(project, "compass-project", null), resource(otherProject, "compass-project", null));
	for (const [rid, parent, minutes] of [[small, project, 1], [large, project, 3], [outside, otherProject, 5]] as const) {
		fixtureResources.push(resource(rid, "dataset", parent));
		fixtureRuns.push({
			buildRid: `${rid}-build`, jobRid: `${rid}-job`, datasetRid: rid,
			branch: "master", status: "SUCCEEDED", startedAt: midnight,
			finishedAt: `${day}T00:0${minutes}:00.000Z`,
		});
		fixtureFiles.push({ path: "test.txt", datasetRid: rid, transactionRid: `${rid}-txn`, sizeBytes: 32, content: "x".repeat(32) });
	}
	resources.push(...fixtureResources);
	buildRuns.push(...fixtureRuns);
	files.push(...fixtureFiles);
});

afterAll(() => {
	for (const run of fixtureRuns) buildRuns.splice(buildRuns.indexOf(run), 1);
	for (const file of fixtureFiles) files.splice(files.indexOf(file), 1);
	for (const entry of fixtureResources) resources.splice(resources.indexOf(entry), 1);
});

const post = async (path: string, payload: unknown) => {
	const url = new URL(`/usage-aggregator/api${path}`, "http://localhost");
	const req = new Request(url, { method: "POST", body: JSON.stringify(payload) });
	const response = await usage.handle({ url, path: url.pathname, method: "POST", req, body: () => req.json() });
	expect(response?.status).toBe(200);
	return response?.json();
};

const attribution = (rid: string) => ({ type: "compassResource", compassResource: rid });
const scope = { type: "project", project: { project } };
const compute = "FOUNDRY_COMPUTE";
const query = {
	aggregation: ["KEEP_INVOICED_DIMENSION", "KEEP_TIMESERIES"],
	filter: { summaryAttribution: [scope] },
	timeBucketRange: { bucketPeriod: "DAILY", range: { startInclusive: midnight, endInclusive: `${day}T23:59:59.999Z` } },
};
const row = (total: number, rid?: string) => ({
	invoicedDimension: compute,
	...(rid ? { granularAttribution: attribution(rid) } : {}),
	usage: { total, timeseries: { [midnight]: total } },
});

const summaryPaths = [
	[`/usage/table/model/${enrollment}/usage/${compute}`, 1],
	[`/usage/table/model/${enrollment}/currency/${compute}`, 0.25],
	[`/usage/table/model/${enrollment}/usage/summary`, 1],
	[`/usage/table/model/${enrollment}/currency/summary`, 0.25],
] as const;

for (const [path, rate] of summaryPaths) {
	test(`aggregates compute using ${path}`, async () => {
		const filter = path.endsWith("/summary") ? { ...query.filter, invoicedDimension: [compute] } : query.filter;
		expect(await post(path, { ...query, filter })).toEqual({ rows: [row(960 * rate)] });
		expect(await post(path, { ...query, filter: { ...filter, summaryAttribution: [{ project: otherProject }] } })).toEqual({ rows: [row(1200 * rate)] });
	});
}

const rankedPaths = [
	[`/usage/table/model/${enrollment}/usage/${compute}/top`, 1],
	[`/usage/table/model/${enrollment}/currency/${compute}/top`, 0.25],
	[`/usage/table/model/${enrollment}/usage/top-rows`, 1],
	[`/usage/table/model/${enrollment}/currency/top-rows`, 0.25],
] as const;

for (const [path, rate] of rankedPaths) {
	test(`pages ranked project rows using ${path}`, async () => {
		const payload = {
			...query,
			aggregation: [...query.aggregation, "KEEP_SUMMARY_ATTRIBUTION"],
			filter: { summaryAttribution: [scope, { project: otherProject }], ...(path.endsWith("top-rows") ? { invoicedDimension: [compute] } : {}) },
		};
		expect(await post(path, { fromRowInclusive: 1, toRowInclusive: 1, ...payload })).toEqual({
			rows: [{ ...row(1200 * rate), summaryAttribution: { type: "project", project: otherProject } }],
		});
		expect(await post(path, { fromRowInclusive: 2, toRowInclusive: 2, ...payload })).toEqual({
			rows: [{ ...row(960 * rate), summaryAttribution: { type: "project", project } }],
		});
	});
}

const granularPaths = [
	[`/usage/table/model/${enrollment}/usage/granular`, 1],
	[`/usage/table/model/${enrollment}/currency/granular`, 0.25],
	[`/usage/table/model/${enrollment}/usage/granular/${compute}`, 1],
	[`/usage/table/model/${enrollment}/currency/granular/${compute}`, 0.25],
	[`/usage/table/model/project/${project}/usage/granular`, 1],
] as const;

for (const [path, rate] of granularPaths) {
	test(`attributes granular rows using ${path}`, async () => {
		const payload = {
			...query,
			filter: path.endsWith("/granular") ? { invoicedDimension: [compute] } : {},
		};
		const first = path.includes("/project/") ? [attribution(large), attribution(outside)] : [attribution(large)];
		expect(await post(path, { granularResources: first, ...payload })).toEqual({ rows: [row(720 * rate, large)] });
		expect(await post(path, { granularResources: [attribution(small)], ...payload })).toEqual({ rows: [row(240 * rate, small)] });
	});
}

test("granular usage without a selection groups resources and an empty selection returns no rows", async () => {
	const path = `/usage/table/model/${enrollment}/usage/granular/FOUNDRY_COMPUTE`;
	expect(await post(path, query)).toEqual({ rows: [row(240, small), row(720, large)] });
	expect(await post(path, { ...query, granularResources: [] })).toEqual({ rows: [] });
});

test("table filters exclude unassigned accounts and invalid ranges are rejected", async () => {
	const path = `/usage/table/model/${enrollment}/usage/summary`;
	expect(await post(path, { ...query, filter: { ...query.filter, usageAccount: ["ri.missing.account"] } })).toEqual({ rows: [] });
	const url = new URL(`/usage-aggregator/api${path}`, "http://localhost");
	const response = await usage.handle({
		url, path: url.pathname, method: "POST", req: new Request(url, { method: "POST" }),
		body: async () => ({ timeBucketRange: { range: { startInclusive: "not-a-date" } } }),
	});
	expect(response?.status).toBe(400);
});

test("project top resources return the requested rank and exclude other projects", async () => {
	const path = `/usage/table/model/project/${project}/top-resources`;
	const payload = { startDate: midnight, filter: { invoicedDimension: compute } };
	expect(await post(path, { ...payload, fromResourceInclusive: 1, toResourceInclusive: 1 })).toEqual({ granularAttributions: { "1": attribution(large) } });
	expect(await post(path, { ...payload, fromResourceInclusive: 2, toResourceInclusive: 2 })).toEqual({ granularAttributions: { "2": attribution(small) } });
});
