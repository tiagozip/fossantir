import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import service from "../services/ontology-v2-aggregate";

registerExtraSeed();

const orders = { type: "base", base: { objectTypeId: "orders" } };

const post = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = (await service.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => body,
	})) as Response;
	return { status: response.status, json: await response.json() };
};

const objectsAggregate = (body: unknown) =>
	post("/api/v2/ontologies/ont/objects/orders/aggregate", body);

const setAggregate = (body: unknown) =>
	post("/api/v2/ontologies/ont/objectSets/aggregate", body);

const metric = (entry: { metrics: { name: string; value: unknown }[] }, name: string) =>
	entry.metrics.find((item) => item.name === name)?.value;

test("counts every order without groups", async () => {
	const { status, json } = await objectsAggregate({
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(status).toBe(200);
	expect(json.excludedItems).toBe(0);
	expect(json.data).toHaveLength(1);
	expect(json.data[0].group).toEqual({});
	expect(metric(json.data[0], "count")).toBe(24);
});

test("sums and averages the unit price and reports min and max", async () => {
	const { json } = await objectsAggregate({
		aggregation: [
			{ type: "sum", field: "quantity", name: "units" },
			{ type: "avg", field: "unit_price", name: "avgPrice" },
			{ type: "min", field: "unit_price", name: "low" },
			{ type: "max", field: "unit_price", name: "high" },
		],
	});
	const [entry] = json.data;
	expect(metric(entry, "units")).toBe(41);
	expect(metric(entry, "avgPrice")).toBeCloseTo(69.325, 6);
	expect(metric(entry, "low")).toBe(9.5);
	expect(metric(entry, "high")).toBe(175);
});

test("groups by an exact property and counts each group", async () => {
	const { json } = await objectsAggregate({
		groupBy: [{ type: "exact", field: "status" }],
		aggregation: [{ type: "count", name: "count" }],
	});
	const counts = Object.fromEntries(
		json.data.map((entry: { group: { status: string } } & { metrics: unknown[] }) => [
			entry.group.status,
			metric(entry, "count"),
		]),
	);
	expect(counts).toEqual({
		cancelled: 2,
		delivered: 15,
		placed: 3,
		returned: 1,
		shipped: 3,
	});
});

test("buckets quantity with a fixed width", async () => {
	const { json } = await objectsAggregate({
		groupBy: [{ type: "fixedWidth", field: "quantity", fixedWidth: 2 }],
		aggregation: [{ type: "count", name: "count" }],
	});
	const counts = json.data.map((entry: { group: { quantity: number } }) => [
		entry.group.quantity,
		metric(entry, "count"),
	]);
	expect(counts).toEqual([
		[0, 15],
		[2, 7],
		[4, 1],
		[6, 1],
	]);
});

test("groups unit price into ranges with an exclusive end", async () => {
	const { json } = await objectsAggregate({
		groupBy: [
			{
				type: "ranges",
				field: "unit_price",
				ranges: [
					{ startValue: 0, endValue: 50 },
					{ startValue: 50, endValue: 200 },
				],
			},
		],
		aggregation: [{ type: "count", name: "count" }],
	});
	const counts = json.data.map((entry: { group: { unit_price: unknown } }) => [
		entry.group.unit_price,
		metric(entry, "count"),
	]);
	expect(counts).toEqual([
		[{ startValue: 0, endValue: 50 }, 12],
		[{ startValue: 50, endValue: 200 }, 12],
	]);
});

test("buckets order timestamps by day and keeps every order", async () => {
	const { status, json } = await objectsAggregate({
		groupBy: [{ type: "duration", field: "ordered_at", value: 1, unit: "DAYS" }],
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(status).toBe(200);
	const total = json.data.reduce(
		(sum: number, entry: { metrics: unknown[] }) => sum + (metric(entry, "count") as number),
		0,
	);
	expect(total).toBe(24);
	for (const entry of json.data)
		expect(entry.group.ordered_at).toMatch(/T00:00:00\.000Z$/);
});

test("applies a where clause before aggregating", async () => {
	const { json } = await objectsAggregate({
		where: { type: "eq", field: "status", value: "delivered" },
		aggregation: [
			{ type: "count", name: "count" },
			{ type: "sum", field: "quantity", name: "units" },
		],
	});
	expect(metric(json.data[0], "count")).toBe(15);
	expect(metric(json.data[0], "units")).toBe(29);
});

test("combines and, or, not and numeric comparisons", async () => {
	const { json } = await objectsAggregate({
		where: {
			type: "and",
			whereClauses: [
				{ type: "gte", field: "quantity", value: 2 },
				{
					type: "not",
					whereClause: { type: "eq", field: "status", value: "cancelled" },
				},
			],
		},
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(metric(json.data[0], "count")).toBe(8);
	const either = await objectsAggregate({
		where: {
			type: "or",
			whereClauses: [
				{ type: "eq", field: "status", value: "returned" },
				{ type: "in", field: "order_id", values: [1, 2] },
			],
		},
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(metric(either.json.data[0], "count")).toBe(3);
});

test("caps groups with maxGroupCount and reports the excluded items", async () => {
	const { json } = await objectsAggregate({
		groupBy: [{ type: "exact", field: "status", maxGroupCount: 2 }],
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(json.data).toHaveLength(2);
	expect(metric(json.data[0], "count")).toBe(15);
	expect(json.excludedItems).toBe(6);
});

test("returns an empty group list when the where clause matches nothing", async () => {
	const grouped = await objectsAggregate({
		where: { type: "eq", field: "status", value: "nothing-like-this" },
		groupBy: [{ type: "exact", field: "status" }],
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(grouped.status).toBe(200);
	expect(grouped.json).toEqual({ excludedItems: 0, data: [] });

	const ungrouped = await objectsAggregate({
		where: { type: "eq", field: "status", value: "nothing-like-this" },
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(ungrouped.json).toEqual({
		excludedItems: 0,
		data: [{ group: {}, metrics: [{ name: "count", value: 0 }] }],
	});
});

test("aggregates an object set definition with a where clause", async () => {
	const { status, json } = await setAggregate({
		objectSet: orders,
		where: { type: "gt", field: "quantity", value: 2 },
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(status).toBe(200);
	expect(metric(json.data[0], "count")).toBe(4);
});

test("rejects an unknown object type and unknown properties", async () => {
	const missing = await post("/api/v2/ontologies/ont/objects/no-such-type/aggregate", {
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(missing.status).toBe(404);
	expect(missing.json.errorName).toBe("ObjectTypeNotFound");

	const unknown = await objectsAggregate({
		groupBy: [{ type: "exact", field: "no_such_property" }],
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(unknown.status).toBe(400);
	expect(unknown.json.parameters.properties).toEqual(["no_such_property"]);
});

test("rejects a malformed aggregation list", async () => {
	const { status, json } = await objectsAggregate({ aggregation: "count" });
	expect(status).toBe(400);
	expect(json.errorCode).toBe("INVALID_ARGUMENT");
});

test("ignores other methods and paths", async () => {
	const url = new URL("http://localhost/api/v2/ontologies/ont/objects/orders/aggregate");
	const response = await service.handle({
		req: new Request(url, { method: "GET" }),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(response).toBeUndefined();
});

test("an object set in the public v2 shape aggregates like the internal one", async () => {
	const { status, json } = await setAggregate({
		objectSet: { type: "base", objectType: "orders" },
		groupBy: [],
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(status).toBe(200);
	expect(metric(json.data[0], "count")).toBe(24);
	const missing = await setAggregate({
		objectSet: { type: "base", objectType: "nope" },
		aggregation: [{ type: "count", name: "count" }],
	});
	expect(missing.status).toBe(404);
});
