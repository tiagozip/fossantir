import { expect, test } from "bun:test";
import { now, resources, schemas } from "../lib/store";
import eddie from "../services/eddie";

const call = async (path: string, method = "GET", payload = {}) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await eddie.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response.json();
};

const seed = (
	name: string,
	fields: { name: string; type: string; nullable?: boolean }[],
) => {
	const rid = `ri.foundry.main.dataset.cb2-${name}`;
	const ts = now();
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: ts,
		updatedAt: ts,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: fields.map((field) => ({ nullable: false, ...field })),
	});
	return rid;
};

const orders = seed("orders", [
	{ name: "order_id", type: "INTEGER" },
	{ name: "customer_id", type: "STRING" },
	{ name: "amount", type: "DOUBLE", nullable: true },
	{ name: "placed_at", type: "TIMESTAMP" },
	{ name: "paid", type: "BOOLEAN" },
]);
const customers = seed("customers", [
	{ name: "customer_id", type: "STRING" },
	{ name: "name", type: "STRING" },
	{ name: "amount", type: "STRING" },
	{ name: "age", type: "INTEGER" },
]);
const archive = seed("archive", [
	{ name: "order_id", type: "LONG" },
	{ name: "customer_id", type: "STRING" },
	{ name: "amount", type: "DOUBLE" },
	{ name: "placed_at", type: "TIMESTAMP" },
	{ name: "paid", type: "BOOLEAN" },
]);

const column = (columnName: string) => ({
	type: "column",
	column: { columnName },
});
const columns = (...names: string[]) => ({
	type: "composite",
	composite: {
		type: "list",
		list: { elements: names.map(column) },
	},
});
const pairs = (...items: [string, string][]) => ({
	type: "composite",
	composite: {
		type: "list",
		list: {
			elements: items.map(([left, right]) => ({
				type: "columnPair",
				columnPair: { left: column(left), right: column(right) },
			})),
		},
	},
});
const enumValue = (value: string) => ({
	type: "enum",
	enum: { value },
});
const literal = (value: string | number) => ({
	type: "literal",
	literal: { type: "string", string: { value } },
});
const dataset = (rid: string) => ({
	type: "dataset",
	dataset: { rid },
});
const output = (id: string, parameterId = "output") => ({
	type: "transformOutput",
	transformOutput: { id, parameterId },
});

const check = (
	transforms: unknown[],
	targets: unknown[] = [],
	extra: Record<string, unknown> = {},
) =>
	call("/instantiated-transforms/check-buildable-compacted", "POST", {
		pipeline: { transforms, targets },
		...extra,
	});

const names = (fields: { name: string }[]) => fields.map((f) => f.name);

const list = (...elements: unknown[]) => ({
	type: "composite",
	composite: { type: "list", list: { elements } },
});
const sorting = (...names: string[]) => ({
	type: "sort",
	sort: {
		columns: names.map((columnName) => ({
			columnName,
			direction: "ASCENDING",
		})),
	},
});
type Field = { name: string; type: string; nullable: boolean };
const schemaOf = (result: Record<string, unknown>, id: string) =>
	(result.outputSchemas as Record<string, Field[]>)[id];

test("sort, dedupe, derive, window and pivot propagate schemas", async () => {
	const result = await check(
		[
			{
				id: "sorted",
				transformId: "sort",
				arguments: { dataset: dataset(orders), sorting: sorting("placed_at") },
			},
			{
				id: "unique",
				transformId: "dedupe",
				arguments: { input: output("sorted"), columns: columns("order_id") },
			},
			{
				id: "computed",
				transformId: "derive",
				arguments: {
					input: output("unique"),
					columns: list(
						{
							alias: "amount_with_tax",
							expression: {
								op: "multiply",
								args: ["amount", { literal: 1.2 }],
							},
						},
						{
							alias: "label",
							expression: {
								op: "concat",
								args: ["customer_id", { literal: "-" }],
							},
						},
						{
							alias: "big",
							expression: {
								op: "if",
								args: [
									{ op: "gt", args: ["order_id", { literal: 100 }] },
									{ literal: "yes" },
									{ literal: "no" },
								],
							},
						},
					),
				},
			},
			{
				id: "ranked",
				transformId: "window",
				arguments: {
					input: output("computed"),
					partitionBy: columns("customer_id"),
					orderBy: sorting("placed_at"),
					windows: list(
						{ function: "rowNumber", alias: "n" },
						{ function: "lag", column: "amount", alias: "previous" },
						{ function: "sum", column: "order_id", alias: "running" },
					),
				},
			},
			{
				id: "wide",
				transformId: "pivot",
				arguments: {
					input: output("ranked"),
					groupBy: columns("customer_id"),
					pivotColumn: column("big"),
					values: list(literal("yes"), literal("no")),
					aggregations: list({
						function: "sum",
						column: "amount",
						alias: "total",
					}),
				},
			},
		],
		[
			{
				id: "out",
				datasetRid: "ri.foundry.main.dataset.cb2-out",
				input: output("wide"),
			},
		],
	);
	expect(result.result.type).toBe("success");
	expect(names(schemaOf(result, "sorted"))).toEqual(
		names(schemaOf(result, "unique")),
	);
	expect(schemaOf(result, "computed").slice(-3)).toEqual([
		{ name: "amount_with_tax", type: "DOUBLE", nullable: true },
		{ name: "label", type: "STRING", nullable: false },
		{ name: "big", type: "STRING", nullable: false },
	]);
	expect(schemaOf(result, "ranked").slice(-3)).toEqual([
		{ name: "n", type: "LONG", nullable: false },
		{ name: "previous", type: "DOUBLE", nullable: true },
		{ name: "running", type: "LONG", nullable: true },
	]);
	expect(schemaOf(result, "wide")).toEqual([
		{ name: "customer_id", type: "STRING", nullable: false },
		{ name: "yes", type: "DOUBLE", nullable: true },
		{ name: "no", type: "DOUBLE", nullable: true },
	]);
	expect(
		Object.keys(
			result.result.success.transforms.ranked.contracts.output.structural
				.dataset.columns,
		),
	).toContain("previous");
});

test("bad computed columns, windows, pivots and sorts are reported", async () => {
	const result = await check([
		{
			id: "badExpr",
			transformId: "derive",
			arguments: {
				input: dataset(orders),
				columns: list(
					{
						alias: "x",
						expression: { op: "add", args: ["customer_id", { literal: 1 }] },
					},
					{ alias: "y", expression: { op: "upper", args: ["ghost"] } },
					{
						alias: "z",
						expression: { op: "cast", args: ["paid"], targetType: "date" },
					},
				),
			},
		},
		{
			id: "badWindow",
			transformId: "window",
			arguments: {
				input: dataset(orders),
				windows: list(
					{ function: "rank" },
					{ function: "avg", column: "customer_id" },
				),
			},
		},
		{
			id: "badPivot",
			transformId: "pivot",
			arguments: {
				input: dataset(orders),
				pivotColumn: column("missing"),
				values: list(),
				aggregations: list({ function: "sum", column: "amount" }),
			},
		},
		{
			id: "badSort",
			transformId: "sort",
			arguments: { dataset: dataset(orders), sorting: sorting("nope") },
		},
	]);
	expect(result.result.type).toBe("error");
	const errors = (id: string) =>
		result.result.error.transforms[id].error.errors.map(
			(e: { type: string }) => e.type,
		);
	expect(errors("badExpr")).toEqual([
		"wrongDataType",
		"missingColumn",
		"invalidCast",
	]);
	expect(errors("badWindow")).toEqual(["generic", "wrongDataType"]);
	expect(errors("badPivot")).toEqual(["missingColumn", "generic"]);
	expect(errors("badSort")).toEqual(["missingColumn"]);
});

const olderTransforms = [
	{
		id: "computed",
		transformId: "derive",
		arguments: {
			input: dataset(customers),
			columns: list({
				alias: "older",
				expression: { op: "add", args: ["age", { literal: 1 }] },
			}),
		},
	},
];

test("check-buildable v2 and v3 answer like the compacted check", async () => {
	for (const path of ["check-buildable-v2", "check-buildable-v3"]) {
		const result = await call(`/instantiated-transforms/${path}`, "POST", {
			pipeline: { transforms: olderTransforms, targets: [] },
		});
		expect(result.result.type).toBe("success");
		expect(schemaOf(result, "computed").at(-1)).toEqual({
			name: "older",
			type: "LONG",
			nullable: false,
		});
	}
});

test("check-testable-compacted checks each unit test against its test data schemas", async () => {
	const result = await call(
		"/instantiated-transforms/check-testable-compacted",
		"POST",
		{
			pipeline: { transforms: olderTransforms, targets: [] },
			tests: [
				{ id: "real", inputs: {} },
				{ id: "stringAge", inputs: { [customers]: "ages-as-text" } },
			],
			testData: [
				{
					id: "ages-as-text",
					schema: { fieldSchemaList: [{ name: "age", type: "STRING" }] },
				},
			],
		},
	);
	expect(result.compactedTypes).toEqual({});
	const byId = Object.fromEntries(
		result.result.map((entry: { testId: string; result: unknown }) => [
			entry.testId,
			entry.result,
		]),
	);
	expect(byId.real.type).toBe("success");
	expect(byId.real.success.transforms.computed).toBeDefined();
	expect(byId.stringAge.type).toBe("error");
	expect(
		byId.stringAge.error.transforms.computed.error.errors[0].type,
	).toBe("wrongDataType");
	expect(byId.stringAge.error.outputs).toEqual({});
	expect(byId.stringAge.error.argumentErrors).toEqual([]);
});
