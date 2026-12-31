import { expect, test } from "bun:test";
import { buildRuns } from "../lib/build-runs";
import usage, { usageResolvers } from "../services/usage-aggregator";

const get = async (path: string) => {
	const url = new URL(path, "http://localhost:5321");
	const response = await usage.handle({
		url,
		path,
		method: "GET",
		req: new Request(url, { method: "GET" }),
		body: async () => ({}),
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

const request = async (path: string, payload: unknown) => {
	const url = new URL(path, "http://localhost:5321");
	const response = await usage.handle({
		url,
		path,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => payload,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

test("billing metadata rest endpoints return expected shape", async () => {
	const metadata = await get("/usage-aggregator/api/billing-metadata/enrollment/ri.test/era/currency");
	expect(metadata.eras[0].value).toBe("USD");

	const dims = await get("/usage-aggregator/api/billing-metadata/enrollment/ri.test/era/invoiced-dimension");
	expect(dims.eras[0].value).toContain("FOUNDRY_ONTOLOGY");

	const current = await get("/usage-aggregator/api/billing-metadata/enrollment/ri.test");
	expect(current.invoiceConfig.currencyConfig).toEqual({ type: "ubp", ubp: { currency: "USD" } });
});

test("billing entity graphql resolver includes currency and object dimensions", async () => {
	const entity = usageResolvers.billingEntity({
		rid: "ri.resource-policy-manager..resource-management-enrollment.fossantir",
	});
	expect(entity).toBeDefined();
	if (!entity) {
		throw new Error("expected billing entity");
	}
	expect(entity.activeInvoiceConfiguration.currency).toBe("USD");
	expect(entity.erasConfiguration.currencyEras[0].currency).toBe("USD");
	expect(entity.erasConfiguration.invoicedDimensionEras[0].invoicedDimensions[0].invoicedDimensionId).toBe("FOUNDRY_COMPUTE");
	expect(entity.erasConfiguration.invoicedDimensionEras[0].invoicedDimensions[0].unit).toBe("COMPUTE_SECONDS");
});

test("compute usage follows build run durations before transaction fallback", async () => {
	const run = {
		buildRid: "ri.foundry.main.build.usage-test",
		jobRid: "ri.foundry.main.job.usage-test",
		datasetRid: "ri.foundry.main.dataset.flights",
		branch: "master",
		status: "SUCCEEDED" as const,
		startedAt: "2026-11-10T00:00:00.000Z",
		finishedAt: "2026-11-10T00:02:00.000Z",
		transactionRid: "ri.foundry-catalog.main.transaction.flights-1",
	};
	buildRuns.push(run);
	try {
		const result = await request("/usage-aggregator/api/usage/table/model/project/ri.compass.main.folder.proj-demo/usage/summary", {
			aggregation: [
				"KEEP_INVOICED_DIMENSION",
				"KEEP_CATEGORY",
				"KEEP_TIMESERIES",
			],
			filter: {
				invoicedDimension: ["FOUNDRY_COMPUTE"],
				category: ["TRANSFORMS"],
			},
			timeBucketRange: {
				range: {
					startInclusive: "2026-11-10T00:00:00.000Z",
					endInclusive: "2026-11-10T23:59:59.999Z",
				},
			},
		}) as { rows: { usage: { total: number; timeseries: Record<string, number> } }[] };
		expect(result.rows).toHaveLength(1);
		expect(result.rows[0].usage.total).toBe(480);
		expect(result.rows[0].usage.timeseries["2026-11-10T00:00:00.000Z"]).toBe(480);
	} finally {
		buildRuns.splice(buildRuns.indexOf(run), 1);
	}
});

test("granular usage never exceeds summary usage for the same period", async () => {
	const model = "/usage-aggregator/api/usage/table/model/ri.resource-policy-manager..resource-management-enrollment.fossantir";
	const timeBucketRange = {
		bucketPeriod: "DAILY",
		range: {
			startInclusive: "2026-10-25T00:00:00.000Z",
			endInclusive: "2026-11-23T23:59:59.999Z",
		},
	};
	const filter = { invoicedDimension: ["FOUNDRY_STORAGE"] };
	const aggregation = ["KEEP_TIMESERIES", "KEEP_INVOICED_DIMENSION"];
	const top = (await request(`${model}/top-resources`, {
		fromResourceInclusive: 1,
		toResourceInclusive: 50,
		rankWindow: "LAST_30_DAYS",
		filter: { invoicedDimension: "FOUNDRY_STORAGE" },
	})) as { granularAttributions: Record<string, { compassResource: string }> };
	const granularResources = Object.values(top.granularAttributions).map((a) => ({
		type: "compassResource",
		compassResource: a.compassResource,
	}));
	type Rows = { rows: { usage: { total: number } }[] };
	const granular = (await request(`${model}/currency/granular`, {
		aggregation,
		filter,
		granularResources,
		timeBucketRange,
	})) as Rows;
	const summary = (await request(`${model}/currency/summary`, {
		aggregation,
		filter,
		timeBucketRange,
	})) as Rows;
	const granularTotal = granular.rows.reduce((sum, row) => sum + row.usage.total, 0);
	expect(summary.rows[0].usage.total - granularTotal).toBeGreaterThanOrEqual(0);
});
