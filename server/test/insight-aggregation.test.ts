import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import service from "../services/object-set-service";

test("Insight v2 counts agree with v1 histogram buckets", async () => {
	registerExtraSeed();
	const results = [];
	for (const endpoint of ["aggregate", "aggregate-v2"]) {
		const url = new URL(`http://localhost/object-set-service/api/${endpoint}`);
		const response = await service.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method: "PUT",
			body: async () => ({
				objectSet: { type: "base", base: { objectTypeId: "orders" } },
				aggregation: {
					metrics: { count: { type: "count", count: {} } },
					subAggregations: {
						statuses: {
							dimension: {
								type: "propertyValue",
								propertyValue: {
									propertyIdentifier: {
										type: "propertyTypeRid",
										propertyTypeRid: "ri.ontology.main.property.orders.status",
									},
									bucketing: { type: "exactValue", exactValue: {} },
								},
							},
							metrics: { count: { type: "count", count: {} } },
							subAggregations: {},
						},
					},
				},
			}),
		});
		if (!response) throw new Error("missing aggregation response");
		results.push((await response.json()).result);
	}
	const [v1, v2] = results;
	expect(v1.metrics.count).toBe(24);
	expect(v2.metrics.count).toEqual({ type: "double", double: 24 });
	expect(v2.subAggregations.statuses.buckets.type).toBe("simpleKeyBuckets");
	expect(v1.subAggregations.statuses.buckets.length).toBe(5);
	expect(
		v1.subAggregations.statuses.buckets.reduce(
			(sum: number, bucket: any) => sum + bucket.metrics.count,
			0,
		),
	).toBe(24);
});

test("Insight Status text filter counts the matching orders", async () => {
	registerExtraSeed();
	const url = new URL("http://localhost/object-set-service/api/aggregate-v2");
	const response = await service.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "PUT",
		body: async () => ({
			objectSet: {
				type: "filtered",
				filtered: {
					objectSet: { type: "base", base: { objectTypeId: "orders" } },
					filter: {
						type: "prefixOnLastToken",
						prefixOnLastToken: {
							query: "delivered",
							propertyIdentifier: { type: "propertyId", propertyId: "status" },
						},
					},
				},
			},
			aggregation: { metrics: { count: { type: "count", count: {} } } },
		}),
	});
	if (!response) throw new Error("missing aggregation response");
	expect((await response.json()).result.metrics.count).toEqual({
		type: "double",
		double: 15,
	});
});

const aggregateV2 = async (aggregation: unknown, objectSet?: unknown) => {
	registerExtraSeed();
	const url = new URL("http://localhost/object-set-service/api/aggregate-v2");
	const response = await service.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "PUT",
		body: async () => ({
			objectSet: objectSet ?? {
				type: "base",
				base: { objectTypeId: "orders" },
			},
			aggregation,
		}),
	});
	if (!response) throw new Error("missing aggregation response");
	return (await response.json()).result;
};

const property = (propertyId: string, bucketing: unknown) => ({
	type: "propertyValue",
	propertyValue: {
		propertyIdentifier: { type: "propertyId", propertyId },
		bucketing,
	},
});
const countMetric = { count: { type: "count", count: {} } };
const keysOf = (aggregation: any) =>
	aggregation.buckets.simpleKeyBuckets.map(
		(bucket: { key: unknown }) => bucket.key,
	);

test("v2 subaggregations honor maxBuckets and report the remainder", async () => {
	const result = await aggregateV2({
		metrics: {},
		subAggregations: {
			status: {
				dimension: property("status", {
					type: "exactValue",
					exactValue: { maxBuckets: 2 },
				}),
				ordering: [
					{
						type: "valueOrdering",
						valueOrdering: { metricName: "count", direction: "DESCENDING" },
					},
				],
				metrics: countMetric,
				subAggregations: {},
			},
		},
	});
	const status = result.subAggregations.status;
	expect(keysOf(status)).toEqual(["delivered", "placed"]);
	expect(status.itemsInOtherBuckets).toBe(6);
	expect(status.resultAccuracy).toEqual({ type: "accurate", accurate: {} });
});

test("v2 subaggregations order by key and filter values", async () => {
	const result = await aggregateV2({
		metrics: {},
		subAggregations: {
			ascending: {
				dimension: property("status", { type: "exactValue", exactValue: {} }),
				ordering: [
					{ type: "keyOrdering", keyOrdering: { direction: "ASCENDING" } },
				],
				metrics: countMetric,
				subAggregations: {},
			},
			included: {
				dimension: property("status", {
					type: "exactValue",
					exactValue: {
						valueFilter: {
							type: "includeValues",
							includeValues: { values: ["shipped", "returned"] },
						},
					},
				}),
				ordering: [],
				metrics: countMetric,
				subAggregations: {},
			},
			excluded: {
				dimension: property("status", {
					type: "exactValue",
					exactValue: {
						valueFilter: {
							type: "excludeValues",
							excludeValues: { values: ["delivered"] },
						},
					},
				}),
				ordering: [],
				metrics: countMetric,
				subAggregations: {},
			},
		},
	});
	expect(keysOf(result.subAggregations.ascending)).toEqual([
		"cancelled",
		"delivered",
		"placed",
		"returned",
		"shipped",
	]);
	expect(keysOf(result.subAggregations.included).sort()).toEqual([
		"returned",
		"shipped",
	]);
	expect(keysOf(result.subAggregations.excluded)).not.toContain("delivered");
});

test("v2 nested subaggregations are scoped to their parent bucket", async () => {
	const result = await aggregateV2({
		metrics: {},
		subAggregations: {
			status: {
				dimension: property("status", { type: "exactValue", exactValue: {} }),
				ordering: [],
				metrics: countMetric,
				subAggregations: {
					customers: {
						dimension: property("customer_id", {
							type: "exactValue",
							exactValue: {},
						}),
						ordering: [],
						metrics: countMetric,
						subAggregations: {},
					},
				},
			},
		},
	});
	for (const bucket of result.subAggregations.status.buckets.simpleKeyBuckets) {
		const inner = bucket.subAggregations.customers.buckets.simpleKeyBuckets;
		expect(
			inner.reduce(
				(sum: number, item: any) => sum + item.metrics.count.double,
				0,
			),
		).toBe(bucket.metrics.count.double);
	}
});

test("v2 creates a null value bucket on request", async () => {
	const result = await aggregateV2(
		{
			metrics: {},
			subAggregations: {
				customers: {
					dimension: property("customer_id", {
						type: "exactValue",
						exactValue: { shouldCreateNullValueBucket: true },
					}),
					ordering: [],
					metrics: countMetric,
					subAggregations: {},
				},
			},
		},
		{ type: "base", base: { objectTypeId: "events" } },
	);
	const customers = result.subAggregations.customers;
	const keyed = customers.buckets.simpleKeyBuckets.reduce(
		(sum: number, item: any) => sum + item.metrics.count.double,
		0,
	);
	expect(customers.nullValueBucket.metrics.count.double).toBeGreaterThan(0);
	expect(keyed + customers.nullValueBucket.metrics.count.double).toBe(
		(
			await aggregateV2(
				{ metrics: countMetric },
				{
					type: "base",
					base: { objectTypeId: "events" },
				},
			)
		).metrics.count.double,
	);
});

const dateBuckets = async (
	unit: string,
	value: number,
	timeZoneId?: string,
) => {
	const result = await aggregateV2({
		metrics: {},
		subAggregations: {
			dates: {
				dimension: property("ordered_at", {
					type: "date",
					date: { interval: { unit, value }, timeZoneId },
				}),
				ordering: [],
				metrics: countMetric,
				subAggregations: {},
			},
		},
	});
	return result.subAggregations.dates.buckets.simpleKeyBuckets as {
		key: string;
		metrics: { count: { double: number } };
	}[];
};
const bucketTotal = (buckets: { metrics: { count: { double: number } } }[]) =>
	buckets.reduce((sum, bucket) => sum + bucket.metrics.count.double, 0);

test("date buckets honor a timeZoneId string on the bucketing", async () => {
	const hour = 3600000;
	const utc = await dateBuckets("DAY", 1);
	expect(utc.every((bucket) => Number(bucket.key) % (24 * hour) === 0)).toBe(
		true,
	);
	const offsets: Record<string, number> = {
		"Asia/Kolkata": 5.5 * hour,
		"America/New_York": -4 * hour,
	};
	for (const [zone, offset] of Object.entries(offsets)) {
		const buckets = await dateBuckets("DAY", 1, zone);
		expect(bucketTotal(buckets)).toBe(24);
		expect(
			buckets.every(
				(bucket) => (Number(bucket.key) + offset) % (24 * hour) === 0,
			),
		).toBe(true);
	}
});

test("multi unit date buckets in a time zone merge into one bucket per interval", async () => {
	const tokyo = await dateBuckets("DAY", 7, "Asia/Tokyo");
	const utc = await dateBuckets("DAY", 7);
	expect(bucketTotal(tokyo)).toBe(24);
	expect(bucketTotal(utc)).toBe(24);
	expect(new Set(tokyo.map((bucket) => bucket.key)).size).toBe(tokyo.length);
	expect(
		tokyo.every(
			(bucket) => (Number(bucket.key) + 9 * 3600000) % 86400000 === 0,
		),
	).toBe(true);
	const months = await dateBuckets("MONTH", 2, "Asia/Tokyo");
	expect(bucketTotal(months)).toBe(24);
	expect(
		months.every(
			(bucket) => new Date(Number(bucket.key) + 9 * 3600000).getUTCDate() === 1,
		),
	).toBe(true);
});
