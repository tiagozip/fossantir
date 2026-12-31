import { expect, test } from "bun:test";
import { clientInputsOf, translateGraph } from "../lib/pbx-translate";
import {
	branches,
	files,
	now,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { pipelineInputDatasetsOf } from "../services/pipeline-executor";
import { startRun } from "../services/build2";
import eddie from "../services/eddie";

type Field = { name: string; type: string; nullable: boolean };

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

const ridOf = (name: string) => `ri.foundry.main.dataset.${name}`;

const dataset = (name: string, csv?: string, fields: Field[] = []) => {
	const rid = ridOf(name);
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
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${name}-master`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: ts,
	});
	if (csv === undefined) return rid;
	const txn = `ri.foundry-catalog.main.transaction.${name}-1`;
	transactions.push({
		rid: txn,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: "data.csv",
		datasetRid: rid,
		transactionRid: txn,
		sizeBytes: Buffer.byteLength(csv),
		content: csv,
	});
	schemas.push({ datasetRid: rid, branchId: "master", fields });
	return rid;
};

const primitive = (body: unknown) => ({ type: "primitive", primitive: body });
const datasetArg = (rid: string) =>
	primitive({ type: "dataset", dataset: { rid, readMode: "DEFAULT" } });
const outputArg = (id: string) =>
	primitive({
		type: "transformOutput",
		transformOutput: { id, parameterId: "dataset" },
	});
const column = (columnName: string) => ({
	type: "column",
	column: { columnName },
});
const string = (value: string) => ({
	type: "literal",
	literal: { type: "string", string: { value } },
});
const integer = (value: number) => ({
	type: "literal",
	literal: { type: "integer", integer: { value } },
});
const expressionArg = (expression: unknown) =>
	primitive({ type: "expression", expression });
const callOf = (expressionId: string, args: Record<string, unknown>) => ({
	type: "columnExpression",
	columnExpression: {
		id: crypto.randomUUID(),
		expressionId,
		expressionVersion: { major: 1 },
		arguments: Object.fromEntries(
			Object.entries(args).map(([name, value]) => [
				name,
				expressionArg(value),
			]),
		),
	},
});
const alias = (name: string, expression: unknown) =>
	callOf("alias", { expression, alias: string(name) });
const list = (...elements: unknown[]) => ({
	type: "composite",
	composite: { type: "list", list: { elements } },
});
const transform = (
	id: string,
	transformId: string,
	args: Record<string, unknown>,
) => ({
	id,
	transformId,
	transformVersion: { major: 1 },
	arguments: args,
});
const target = (datasetRid: string, transformId: string, extra = {}) => ({
	id: crypto.randomUUID(),
	target: {
		type: "dataset",
		dataset: { datasetRid, columns: [], expectationChecks: [] },
	},
	source: {
		type: "transform",
		transform: {
			instantiatedTransformId: transformId,
			outputParameterId: "dataset",
		},
	},
	unmarkings: [],
	...extra,
});

const pushGraph = async (snapshot: Record<string, unknown>) => {
	const created = await call(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{
			createRequest: { name: "Client graph", parentFolder: "project" },
		},
	);
	await call(
		`/pipelines-v2/${created.pipeline.rid}/sandboxes/${created.initialSandbox.id}/push`,
		"POST",
		{ snapshot, message: "graph" },
	);
};

const ordersRid = dataset(
	"pbx_orders",
	"order_id,cust,amount,region\n1,c1,10,eu\n2,c2,25,us\n3,c1,40,eu\n4,c3,5,us\n5,c2,60,eu\n",
	[
		{ name: "order_id", type: "INTEGER", nullable: false },
		{ name: "cust", type: "STRING", nullable: false },
		{ name: "amount", type: "INTEGER", nullable: false },
		{ name: "region", type: "STRING", nullable: false },
	],
);
const customersRid = dataset(
	"pbx_customers",
	"code,name\nc1,Ada\nc2,Bob\nc4,Dee\n",
	[
		{ name: "code", type: "STRING", nullable: false },
		{ name: "name", type: "STRING", nullable: false },
	],
);
const extraRid = dataset(
	"pbx_orders_extra",
	"order_id,cust,amount,region\n9,c9,99,us\n",
	[
		{ name: "order_id", type: "INTEGER", nullable: false },
		{ name: "cust", type: "STRING", nullable: false },
		{ name: "amount", type: "INTEGER", nullable: false },
		{ name: "region", type: "STRING", nullable: false },
	],
);

const rowsOf = async (rid: string) =>
	(await execute(scan(rid), { maxRows: 0 })).rows as unknown[][];

test("filter and sort run through a build and the output rows are readable", async () => {
	const output = dataset("pbx_big_orders");
	await pushGraph({
		transforms: [
			transform("big", "filter", {
				dataset: datasetArg(ordersRid),
				filterCondition: expressionArg(
					callOf("greaterThanOrEquals", {
						left: column("amount"),
						right: integer(25),
					}),
				),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("big"),
				sorting: primitive({
					type: "sort",
					sort: {
						columns: [{ columnName: "amount", direction: "DESCENDING" }],
					},
				}),
			}),
		],
		targets: [target(output, "ordered")],
	});
	expect(pipelineInputDatasetsOf(output)).toEqual([ordersRid]);
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	expect(run.status).toBe("SUCCEEDED");
	expect(await rowsOf(output)).toEqual([
		[5, "c2", 60, "eu"],
		[3, "c1", 40, "eu"],
		[2, "c2", 25, "us"],
	]);
});

test("join then aggregate groups the joined rows", async () => {
	const output = dataset("pbx_spend_by_name");
	await pushGraph({
		transforms: [
			transform("joined", "frontendJoin", {
				left: datasetArg(ordersRid),
				right: datasetArg(customersRid),
				type: primitive({ type: "enum", enum: { value: "inner" } }),
				joinKey: list({
					type: "tuple",
					tuple: { left: column("cust"), right: column("code") },
				}),
				leftColumnsToKeep: primitive(list(column("amount"))),
				rightColumnsToKeep: primitive(list(column("name"))),
				rightSidePrefix: primitive(string("")),
			}),
			transform("totals", "aggregate", {
				dataset: outputArg("joined"),
				groupByColumns: list(column("name")),
				aggregations: list(
					alias("total", callOf("sum", { expression: column("amount") })),
					alias("orders", callOf("count", {})),
				),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("totals"),
				sorting: primitive({
					type: "sort",
					sort: { columns: [{ columnName: "name", direction: "ASCENDING" }] },
				}),
			}),
		],
		targets: [target(output, "ordered")],
	});
	expect(pipelineInputDatasetsOf(output).sort()).toEqual(
		[customersRid, ordersRid].sort(),
	);
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	expect(
		(await rowsOf(output)).map(([name, total, orders]) => [
			name,
			Number(total),
			Number(orders),
		]),
	).toEqual([
		["Ada", 50, 2],
		["Bob", 85, 2],
	]);
});

test("left join keeps unmatched rows and prefixes right columns", async () => {
	const output = dataset("pbx_left_join");
	await pushGraph({
		transforms: [
			transform("joined", "frontendJoin", {
				left: datasetArg(ordersRid),
				right: datasetArg(customersRid),
				type: primitive({ type: "enum", enum: { value: "left" } }),
				joinKey: list({
					type: "tuple",
					tuple: { left: column("cust"), right: column("code") },
				}),
				leftColumnsToKeep: primitive(list(column("order_id"), column("cust"))),
				rightColumnsToKeep: primitive(list(column("name"))),
				rightSidePrefix: primitive(string("c_")),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("joined"),
				sorting: primitive({
					type: "sort",
					sort: { columns: [{ columnName: "order_id", direction: "ASCENDING" }] },
				}),
			}),
		],
		targets: [target(output, "ordered")],
	});
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	const result = await execute(scan(output), { maxRows: 0 });
	expect(result.columns.map((c) => c.name)).toEqual([
		"order_id",
		"cust",
		"c_name",
	]);
	expect(result.rows).toEqual([
		[1, "c1", "Ada"],
		[2, "c2", "Bob"],
		[3, "c1", "Ada"],
		[4, "c3", null],
		[5, "c2", "Bob"],
	]);
});

test("union by name stacks two inputs and project adds computed columns", async () => {
	const output = dataset("pbx_union_project");
	await pushGraph({
		transforms: [
			transform("stacked", "unionByName", {
				datasetsToUnion: list(datasetArg(ordersRid), datasetArg(extraRid)),
			}),
			transform("us", "filter", {
				dataset: outputArg("stacked"),
				filterCondition: expressionArg(
					callOf("and", {
						conditions: callOf("equals", {
							left: column("region"),
							right: string("us"),
						}),
						other: callOf("not", {
							value: callOf("lessThan", {
								left: column("amount"),
								right: integer(10),
							}),
						}),
					}),
				),
			}),
			transform("shaped", "project", {
				dataset: outputArg("us"),
				columns: list(
					column("order_id"),
					alias(
						"with_tax",
						callOf("add", {
							left: callOf("multiply", {
								left: column("amount"),
								right: integer(2),
							}),
							right: integer(1),
						}),
					),
				),
				keepRemainingColumns: primitive({
					type: "literal",
					literal: { type: "boolean", boolean: { value: false } },
				}),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("shaped"),
				sorting: primitive({
					type: "sort",
					sort: {
						columns: [{ columnName: "order_id", direction: "ASCENDING" }],
					},
				}),
			}),
		],
		targets: [target(output, "ordered")],
	});
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	const result = await execute(scan(output), { maxRows: 0 });
	expect(result.columns.map((c) => c.name)).toEqual(["order_id", "with_tax"]);
	expect(result.rows).toEqual([
		[2, 51],
		[9, 199],
	]);
});

test("project that keeps remaining columns overrides a column in place", async () => {
	const output = dataset("pbx_keep_remaining");
	await pushGraph({
		transforms: [
			transform("upper", "applyExpression", {
				dataset: datasetArg(customersRid),
				expression: expressionArg(
					alias("name", callOf("upper", { value: column("name") })),
				),
			}),
		],
		targets: [target(output, "upper")],
	});
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	const result = await execute(scan(output), { maxRows: 0 });
	expect(result.columns.map((c) => c.name)).toEqual(["code", "name"]);
	expect(result.rows).toEqual([
		["c1", "ADA"],
		["c2", "BOB"],
		["c4", "DEE"],
	]);
});

test("a target can write straight from an input dataset and honours writeMode", async () => {
	const output = dataset("pbx_copy");
	await pushGraph({
		transforms: [],
		targets: [
			{
				id: crypto.randomUUID(),
				target: {
					type: "dataset",
					dataset: { datasetRid: output, columns: [] },
				},
				source: { type: "dataset", dataset: { rid: customersRid } },
				writeMode: "SNAPSHOT",
			},
		],
	});
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	expect(await rowsOf(output)).toEqual([
		["c1", "Ada"],
		["c2", "Bob"],
		["c4", "Dee"],
	]);
});

test("translateGraph returns one plan per output and reports its inputs", async () => {
	const snapshot = {
		transforms: [
			transform("big", "filter", {
				dataset: datasetArg(ordersRid),
				filterCondition: expressionArg(
					callOf("equals", { left: column("region"), right: string("eu") }),
				),
			}),
		],
		targets: [
			target("ri.foundry.main.dataset.out_a", "big"),
			target("ri.foundry.main.dataset.out_b", "big", { writeMode: "APPEND" }),
		],
	};
	const all = await translateGraph(snapshot, { columnsOf: async () => [] });
	expect(all.map((o) => [o.datasetRid, o.writeMode])).toEqual([
		["ri.foundry.main.dataset.out_a", "SNAPSHOT"],
		["ri.foundry.main.dataset.out_b", "APPEND"],
	]);
	expect(all[0].plan.kind).toBe("filter");
	expect(all[0].inputs).toEqual([ordersRid]);
	const only = await translateGraph(snapshot, {
		outputs: ["ri.foundry.main.dataset.out_b"],
	});
	expect(only).toHaveLength(1);
	expect(clientInputsOf(snapshot, "ri.foundry.main.dataset.out_a")).toEqual([
		ordersRid,
	]);
});

test("unsupported transforms and expressions fail with the reason", async () => {
	const unknownTransform = {
		transforms: [transform("x", "pivotMagic", { dataset: datasetArg(ordersRid) })],
		targets: [target("ri.foundry.main.dataset.out_c", "x")],
	};
	await expect(translateGraph(unknownTransform)).rejects.toThrow(
		"unsupported transform type pivotMagic",
	);
	const unknownExpression = {
		transforms: [
			transform("x", "filter", {
				dataset: datasetArg(ordersRid),
				filterCondition: expressionArg(callOf("frobnicate", {})),
			}),
		],
		targets: [target("ri.foundry.main.dataset.out_d", "x")],
	};
	await expect(translateGraph(unknownExpression)).rejects.toThrow(
		"unsupported expression frobnicate",
	);
});

test("a transform cycle is rejected", async () => {
	const snapshot = {
		transforms: [
			transform("a", "filter", {
				dataset: outputArg("b"),
				filterCondition: expressionArg(string("x")),
			}),
			transform("b", "noOpTable", { dataset: outputArg("a") }),
		],
		targets: [target("ri.foundry.main.dataset.out_e", "a")],
	};
	await expect(translateGraph(snapshot)).rejects.toThrow("pipeline cycle");
});

const sortBy = (...columns: [string, string][]) =>
	primitive({
		type: "sort",
		sort: {
			columns: columns.map(([columnName, direction]) => ({
				columnName,
				direction,
			})),
		},
	});

const plain = (rows: unknown[][]) =>
	rows.map((row) =>
		row.map((value) =>
			typeof value === "bigint" ||
			(typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value))
				? Number(value)
				: value,
		),
	);

const build = async (
	name: string,
	transforms: unknown[],
	last: string,
	extra = {},
) => {
	const output = dataset(name);
	await pushGraph({ transforms, targets: [target(output, last)], ...extra });
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	expect(run.status).toBe("SUCCEEDED");
	return plain(await rowsOf(output));
};

test("windowedProject adds row numbers, lag, running sums and ranks per partition", async () => {
	const rows = await build(
		"pbx_windowed",
		[
			transform("w", "windowedProject", {
				dataset: datasetArg(ordersRid),
				partitionBy: list(column("region")),
				orderBy: sortBy(["order_id", "ASCENDING"]),
				expressions: list(
					alias("n", callOf("rowNumber", {})),
					alias("prev", callOf("lag", { expression: column("amount") })),
					alias("running", callOf("sum", { expression: column("amount") })),
					alias(
						"best",
						callOf("rank", { orderBy: sortBy(["amount", "DESCENDING"]) }),
					),
				),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("w"),
				sorting: sortBy(["order_id", "ASCENDING"]),
			}),
		],
		"ordered",
	);
	expect(rows).toEqual([
		[1, "c1", 10, "eu", 1, null, 10, 3],
		[2, "c2", 25, "us", 1, null, 25, 1],
		[3, "c1", 40, "eu", 2, 10, 50, 2],
		[4, "c3", 5, "us", 2, 25, 30, 2],
		[5, "c2", 60, "eu", 3, 40, 110, 1],
	]);
});

test("dropDuplicates keeps one row per key and drop removes columns", async () => {
	const rows = await build(
		"pbx_dedupe",
		[
			transform("d", "dropDuplicates", {
				dataset: datasetArg(ordersRid),
				columns: list(column("cust")),
			}),
			transform("x", "drop", {
				dataset: outputArg("d"),
				columns: list(column("region"), column("order_id")),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("x"),
				sorting: sortBy(["cust", "ASCENDING"]),
			}),
		],
		"ordered",
	);
	expect(rows).toEqual([
		["c1", 10],
		["c2", 25],
		["c3", 5],
	]);
});

test("pivot spreads a column's values into aggregated columns", async () => {
	const rows = await build(
		"pbx_pivot",
		[
			transform("p", "pivot", {
				dataset: datasetArg(ordersRid),
				groupByColumns: list(column("cust")),
				pivotColumn: column("region"),
				aggregations: list(
					alias("total", callOf("sum", { expression: column("amount") })),
				),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("p"),
				sorting: sortBy(["cust", "ASCENDING"]),
			}),
		],
		"ordered",
	);
	expect(rows).toEqual([
		["c1", 50, null],
		["c2", 60, 25],
		["c3", null, 5],
	]);
});

test("unpivot turns columns into name and value rows", async () => {
	const rows = await build(
		"pbx_unpivot",
		[
			transform("u", "unpivot", {
				dataset: datasetArg(customersRid),
				columns: list(column("name")),
				nameColumn: primitive(string("field")),
				valueColumn: primitive(string("val")),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("u"),
				sorting: sortBy(["code", "ASCENDING"]),
			}),
		],
		"ordered",
	);
	expect(rows).toEqual([
		["c1", "name", "Ada"],
		["c2", "name", "Bob"],
		["c4", "name", "Dee"],
	]);
});

test("parameter references resolve from the snapshot and from overrides", async () => {
	const transforms = [
		transform("big", "filter", {
			dataset: datasetArg(ordersRid),
			filterCondition: expressionArg(
				callOf("greaterThan", {
					left: column("amount"),
					right: { type: "parameter", parameter: { parameterId: "minAmount" } },
				}),
			),
		}),
		transform("ordered", "sort", {
			dataset: outputArg("big"),
			sorting: sortBy(["order_id", "ASCENDING"]),
		}),
	];
	const rows = await build("pbx_param", transforms, "ordered", {
		parameters: [{ id: "minAmount", value: integer(30) }],
	});
	expect(rows.map((r) => r[0])).toEqual([3, 5]);
	const plans = await translateGraph(
		{
			transforms,
			targets: [target(ridOf("pbx_param"), "ordered")],
			parameters: [{ id: "minAmount", value: integer(30) }],
		},
		{ parameters: { minAmount: integer(50) } },
	);
	const overridden = await execute(plans[0].plan, { maxRows: 0 });
	expect(plain(overridden.rows as unknown[][]).map((r) => r[0])).toEqual([5]);
	await expect(
		translateGraph({
			transforms,
			targets: [target(ridOf("pbx_param"), "ordered")],
		}),
	).rejects.toThrow("unknown pipeline parameter minAmount");
});

const current = () => callOf("currentColumn", {});
const boolean = (value: boolean) =>
	primitive({
		type: "literal",
		literal: { type: "boolean", boolean: { value } },
	});

test("projectOnCondition applies one expression to every matching column", async () => {
	const rows = await build(
		"pbx_project_on_condition",
		[
			transform("p", "projectOnCondition", {
				dataset: datasetArg(ordersRid),
				condition: expressionArg(
					callOf("columnNameIn", {
						names: list(string("order_id"), string("amount")),
					}),
				),
				expressionToApply: expressionArg(
					callOf("multiply", { left: current(), right: integer(2) }),
				),
				outputColumnName: { type: "concat", concat: { suffix: "_x2" } },
				keepMatchedColumns: boolean(true),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("p"),
				sorting: sortBy(["order_id", "ASCENDING"]),
			}),
		],
		"ordered",
	);
	expect(rows[0]).toEqual([1, "c1", 10, "eu", 2, 20]);
	expect(rows.length).toBe(5);
});

test("projectOnCondition replaces matched columns by default", async () => {
	const rows = await build(
		"pbx_project_on_condition_replace",
		[
			transform("p", "projectOnCondition", {
				dataset: datasetArg(ordersRid),
				condition: expressionArg(
					callOf("columnNameMatches", { pattern: string("^amo") }),
				),
				expressionToApply: expressionArg(
					callOf("add", { left: current(), right: integer(1) }),
				),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("p"),
				sorting: sortBy(["order_id", "ASCENDING"]),
			}),
		],
		"ordered",
	);
	expect(rows[0]).toEqual([1, "c1", "eu", 11]);
});

test("aggregateOnCondition runs each aggregation over every matching column", async () => {
	const rows = await build(
		"pbx_aggregate_on_condition",
		[
			transform("a", "aggregateOnCondition", {
				dataset: datasetArg(ordersRid),
				groupByColumns: list(column("region")),
				condition: expressionArg(
					callOf("or", {
						a: callOf("columnNameEquals", { name: string("amount") }),
						b: callOf("columnNameEquals", { name: string("order_id") }),
					}),
				),
				expressionsToApply: list(
					alias("max_{column}", callOf("max", { expression: current() })),
					callOf("sum", { expression: current() }),
				),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("a"),
				sorting: sortBy(["region", "ASCENDING"]),
			}),
		],
		"ordered",
	);
	expect(rows).toEqual([
		["eu", 5, 9, 60, 110],
		["us", 4, 6, 25, 30],
	]);
});

test("histogramChart counts rows per equal width bin", async () => {
	const rows = await build(
		"pbx_histogram",
		[
			transform("h", "histogramChart", {
				dataset: datasetArg(ordersRid),
				column: column("amount"),
				binCount: integer(2),
			}),
		],
		"h",
	);
	expect(rows).toEqual([
		[5, 32.5, 3],
		[32.5, 60, 2],
	]);
});

test("kmeans assigns every row to its nearest centroid", async () => {
	const rows = await build(
		"pbx_kmeans",
		[
			transform("k", "kmeans", {
				dataset: datasetArg(ordersRid),
				columns: list(column("amount")),
				k: integer(2),
			}),
			transform("ordered", "sort", {
				dataset: outputArg("k"),
				sorting: sortBy(["order_id", "ASCENDING"]),
			}),
		],
		"ordered",
	);
	expect(rows.map((row) => [row[0], row[4]])).toEqual([
		[1, 0],
		[2, 1],
		[3, 1],
		[4, 0],
		[5, 1],
	]);
});

test("a text block has no output to build", async () => {
	await expect(
		translateGraph({
			transforms: [transform("note", "textBlock", {})],
			targets: [target(ridOf("pbx_note"), "note")],
		}),
	).rejects.toThrow("text block and has no output");
});
