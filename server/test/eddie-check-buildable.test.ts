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
	const rid = `ri.foundry.main.dataset.cb-${name}`;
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

test("a valid graph passes and every node gets an output schema", async () => {
	const result = await check(
		[
			{
				id: "narrow",
				transformId: "select",
				arguments: {
					input: dataset(orders),
					columns: columns("order_id", "customer_id", "amount"),
				},
			},
			{
				id: "big",
				transformId: "filter",
				arguments: {
					input: output("narrow"),
					column: column("amount"),
					operator: enumValue("gt"),
					value: literal("10"),
				},
			},
			{
				id: "joined",
				transformId: "join",
				arguments: {
					left: output("big"),
					right: dataset(customers),
					joinType: enumValue("left"),
					on: pairs(["customer_id", "customer_id"]),
				},
			},
			{
				id: "renamed",
				transformId: "rename",
				arguments: {
					input: output("joined"),
					renames: pairs(["name", "customer_name"]),
				},
			},
			{
				id: "typed",
				transformId: "cast",
				arguments: {
					input: output("renamed"),
					column: column("order_id"),
					targetType: enumValue("string"),
				},
			},
			{
				id: "totals",
				transformId: "aggregate",
				arguments: {
					input: output("typed"),
					groupBy: columns("customer_name"),
					aggregations: {
						type: "composite",
						composite: {
							type: "list",
							list: {
								elements: [
									{ column: "amount", function: "sum", alias: "total" },
									{ function: "count" },
									{ column: "age", function: "avg" },
								],
							},
						},
					},
				},
			},
		],
		[{ id: "out", datasetRid: "ri.foundry.main.dataset.cb-out", input: output("totals") }],
	);
	expect(result.result.type).toBe("success");
	expect(names(result.outputSchemas.narrow)).toEqual([
		"order_id",
		"customer_id",
		"amount",
	]);
	expect(names(result.outputSchemas.joined)).toEqual([
		"order_id",
		"customer_id",
		"amount",
		"customer_id_right",
		"name",
		"amount_right",
		"age",
	]);
	expect(
		result.outputSchemas.joined.filter((f: { nullable: boolean }) => f.nullable).length,
	).toBe(5);
	expect(names(result.outputSchemas.renamed)).toContain("customer_name");
	expect(
		result.outputSchemas.typed.find((f: { name: string }) => f.name === "order_id").type,
	).toBe("STRING");
	expect(result.outputSchemas.totals).toEqual([
		{ name: "customer_name", type: "STRING", nullable: true },
		{ name: "total", type: "DOUBLE", nullable: true },
		{ name: "count", type: "LONG", nullable: false },
		{ name: "avg_age", type: "DOUBLE", nullable: true },
	]);
	const contract = result.result.success.transforms.totals.contracts.output;
	expect(contract.structural.type).toBe("dataset");
	expect(Object.keys(contract.structural.dataset.columns)).toEqual([
		"customer_name",
		"total",
		"count",
		"avg_age",
	]);
	expect(result.result.success.targets.out).toEqual({ warnings: [] });
});

test("a missing column is reported on the node that uses it", async () => {
	const result = await check([
		{
			id: "pick",
			transformId: "select",
			arguments: {
				input: dataset(orders),
				columns: columns("order_id", "nope"),
			},
		},
		{
			id: "after",
			transformId: "filter",
			arguments: {
				input: output("pick"),
				column: column("order_id"),
				operator: enumValue("eq"),
				value: literal("1"),
			},
		},
	]);
	expect(result.result.type).toBe("error");
	const entries = result.result.error.transforms;
	expect(entries.pick.error.errors).toEqual([
		{ type: "missingColumn", missingColumn: { name: "nope" } },
	]);
	expect(entries.after.type).toBe("error");
	expect(entries.after.error.errors[0].generic.message).toContain("pick");
	expect(result.outputSchemas.pick).toBeUndefined();
});

test("type mismatches are reported for joins, casts, filters, aggregates and unions", async () => {
	const result = await check([
		{
			id: "badJoin",
			transformId: "join",
			arguments: {
				left: dataset(orders),
				right: dataset(customers),
				on: pairs(["order_id", "customer_id"]),
			},
		},
		{
			id: "badCast",
			transformId: "cast",
			arguments: {
				input: dataset(orders),
				column: column("paid"),
				targetType: enumValue("date"),
			},
		},
		{
			id: "badFilter",
			transformId: "filter",
			arguments: {
				input: dataset(orders),
				column: column("paid"),
				operator: enumValue("gt"),
				value: literal("true"),
			},
		},
		{
			id: "badSum",
			transformId: "aggregate",
			arguments: {
				input: dataset(customers),
				aggregations: {
					type: "composite",
					composite: {
						type: "list",
						list: { elements: [{ column: "name", function: "sum" }] },
					},
				},
			},
		},
		{
			id: "badUnion",
			transformId: "union",
			arguments: { inputs: [dataset(orders), dataset(customers)] },
		},
	]);
	const entries = result.result.error.transforms;
	expect(entries.badJoin.error.errors[0]).toEqual({
		type: "incompatibleColumnTypes",
		incompatibleColumnTypes: {
			leftColumn: "customer_id",
			rightColumn: "order_id",
			leftType: { types: [{ physicalType: { type: "string", string: {} } }] },
			rightType: { types: [{ physicalType: { type: "integer", integer: {} } }] },
		},
	});
	expect(entries.badCast.error.errors[0]).toEqual({
		type: "invalidCast",
		invalidCast: {
			source: { types: [{ physicalType: { type: "boolean", boolean: {} } }] },
			target: { type: "date", date: {} },
		},
	});
	expect(entries.badFilter.error.errors[0].type).toBe("wrongDataType");
	expect(entries.badSum.error.errors[0].type).toBe("wrongDataType");
	const unionTypes = entries.badUnion.error.errors.map(
		(e: { type: string }) => e.type,
	);
	expect(unionTypes).toContain("missingColumn");
	expect(unionTypes).not.toContain("transformNotFound");
});

test("union widens numeric columns and merges nullability", async () => {
	const result = await check([
		{
			id: "stack",
			transformId: "union",
			arguments: { inputs: [dataset(orders), dataset(archive)] },
		},
	]);
	expect(result.result.type).toBe("success");
	const order = result.outputSchemas.stack.find(
		(f: { name: string }) => f.name === "order_id",
	);
	expect(order.type).toBe("LONG");
	const widened = await check([
		{
			id: "reverse",
			transformId: "union",
			arguments: { inputs: [dataset(archive), dataset(orders)] },
		},
	]);
	expect(
		widened.outputSchemas.reverse.find(
			(f: { name: string }) => f.name === "order_id",
		).type,
	).toBe("LONG");
	expect(
		widened.outputSchemas.reverse.find(
			(f: { name: string }) => f.name === "amount",
		).nullable,
	).toBe(true);
});

test("cycles are reported on every transform in the loop", async () => {
	const result = await check([
		{
			id: "a",
			transformId: "select",
			arguments: { input: output("b"), columns: columns("order_id") },
		},
		{
			id: "b",
			transformId: "select",
			arguments: { input: output("a"), columns: columns("order_id") },
		},
		{
			id: "c",
			transformId: "select",
			arguments: { input: dataset(orders), columns: columns("order_id") },
		},
	]);
	expect(result.result.type).toBe("error");
	const entries = result.result.error.transforms;
	expect(entries.a.error.errors).toEqual([
		{ type: "transformCycle", transformCycle: {} },
	]);
	expect(entries.b.error.errors).toEqual([
		{ type: "transformCycle", transformCycle: {} },
	]);
	expect(entries.c.type).toBe("success");
});

test("duplicate outputs, dangling references and unsupported transforms are reported", async () => {
	const result = await check(
		[
			{
				id: "ok",
				transformId: "select",
				arguments: { input: dataset(orders), columns: columns("order_id") },
			},
			{ id: "weird", transformId: "pivotEverything", arguments: {} },
			{
				id: "dangling",
				transformId: "select",
				arguments: { input: output("ghost"), columns: columns("order_id") },
			},
			{
				id: "wrongOutput",
				transformId: "select",
				arguments: {
					input: output("ok", "second"),
					columns: columns("order_id"),
				},
			},
			{
				id: "missingInput",
				transformId: "select",
				arguments: {
					input: dataset("ri.foundry.main.dataset.cb-never"),
					columns: columns("order_id"),
				},
			},
			{ id: "bare", transformId: "join", arguments: {} },
		],
		[
			{ id: "t1", datasetRid: "ri.foundry.main.dataset.cb-dup", input: output("ok") },
			{ id: "t2", datasetRid: "ri.foundry.main.dataset.cb-dup", input: output("ok") },
			{
				id: "t3",
				datasetRid: "ri.foundry.main.dataset.cb-keyed",
				input: output("ok"),
				primaryKey: ["order_id", "missing_key"],
			},
			{ id: "t4", datasetRid: "ri.foundry.main.dataset.cb-fine", input: output("ok") },
		],
	);
	const transforms = result.result.error.transforms;
	const targets = result.result.error.targets;
	expect(transforms.ok.type).toBe("success");
	expect(transforms.weird.error.errors[0]).toEqual({
		type: "transformNotFound",
		transformNotFound: { transformId: "pivotEverything" },
	});
	expect(transforms.dangling.error.errors[0].type).toBe(
		"transformOutputDoesNotExist",
	);
	expect(transforms.wrongOutput.error.errors[0]).toEqual({
		type: "transformOutputNotFound",
		transformOutputNotFound: { transformId: "ok", outputParameterId: "second" },
	});
	expect(transforms.missingInput.error.errors[0].generic.message).toContain(
		"does not exist",
	);
	expect(transforms.bare.error.errors.length).toBe(3);
	expect(targets.t1.error.errors[0].generic.message).toContain("more than one");
	expect(targets.t2.error.errors[0].generic.message).toContain("more than one");
	expect(targets.t3.error.errors).toEqual([
		{ type: "missingColumn", missingColumn: { name: "missing_key" } },
	]);
	expect(targets.t4.type).toBe("success");
});

test("an output wired to a missing transform is an error", async () => {
	const result = await check(
		[],
		[{ id: "t1", datasetRid: "ri.foundry.main.dataset.cb-x", input: output("ghost") }],
	);
	expect(result.result.error.targets.t1.error.errors[0].type).toBe(
		"transformOutputDoesNotExist",
	);
});

test("the executor graph format and logic transforms still validate", async () => {
	const result = await check(
		[
			{ id: "t1", type: "select", input: orders, columns: ["order_id", "amount"] },
			{
				id: "t2",
				type: "filter",
				input: "t1",
				column: "amount",
				op: "gt",
				value: 5,
			},
			{
				id: "t3",
				type: "join",
				left: "t2",
				right: customers,
				on: [["order_id", "age"]],
				joinType: "left",
			},
			{
				id: "t4",
				type: "rename",
				input: "t3",
				renames: { amount: "total" },
			},
			{
				id: "lit",
				transformId: "literalIdentity",
				arguments: {
					literal: {
						type: "primitive",
						primitive: { type: "computableLiteral" },
					},
				},
			},
		],
		[{ id: "target-1", datasetRid: "ri.foundry.main.dataset.cb-o", input: "t4" }],
	);
	expect(result.result.type).toBe("success");
	expect(names(result.outputSchemas.t4)).toEqual([
		"order_id",
		"total",
		"customer_id",
		"name",
		"amount_right",
		"age",
	]);
	expect(result.result.success.transforms.lit.contracts.output.structural.type).toBe(
		"literal",
	);
	const broken = await check([
		{ id: "t1", type: "select", input: orders, columns: ["order_id", "zzz"] },
	]);
	expect(broken.result.error.transforms.t1.error.errors[0]).toEqual({
		type: "missingColumn",
		missingColumn: { name: "zzz" },
	});
});

test("the transform catalog lists the dataset transforms with their parameters", async () => {
	const all = await call("/transformations/all");
	const byId = Object.fromEntries(
		all.allTransformDefinitions.map((d: { id: string }) => [d.id, d]),
	);
	for (const id of [
		"select",
		"filter",
		"rename",
		"cast",
		"join",
		"aggregate",
		"union",
		"literalIdentity",
	])
		expect(byId[id]).toBeDefined();
	expect(byId.join.argumentOrder).toEqual(["left", "right", "joinType", "on"]);
	expect(byId.join.inputArity).toBe(2);
	expect(byId.union.inputArity).toBe("variadic");
	expect(byId.filter.arguments.value.isOptional).toBe(true);
	expect(byId.select.outputs.output.type.type).toBe("dataset");
});
