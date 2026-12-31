import { expect, test } from "bun:test";
import { datasetCode } from "../lib/dataset-code";
import { registerExtraSeed } from "../lib/seed-extra";
import { branches, files, filesOf, resources, transactions } from "../lib/store";
import contour from "../services/contour";

registerExtraSeed();

const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const req = new Request(url, { method });
	const response = await contour.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	expect(response).toBeInstanceOf(Response);
	return response as Response;
};

test("create an analysis and stream the actual orders with column metadata", async () => {
	const analysis = await (
		await call("/analyses/create-analysis/v3?name=Orders", "POST")
	).json();
	expect(analysis.rid).toStartWith("ri.contour.main.analysis.");
	const ref = await (
		await call("/refs", "POST", {
			id: "ri.foundry.main.dataset.orders",
			refName: "orders",
		})
	).json();
	const updated = await (
		await call(`/analyses/${analysis.rid}/metadata/refs`, "POST", {
			refId: ref.id.rid,
		})
	).json();
	expect(updated.refs).toEqual([ref.id]);
	const snapshot = await (
		await call(`/refs/${ref.id.rid}/nodes/${ref.head.id}/board`)
	).json();
	expect(snapshot.snapshots[0].boardType).toBe("starting");
	const computation = `/results/v2/v2/refs/${ref.id.rid}/nodes/${ref.head.id}/compute-from-board`;
	const job = await (
		await call(computation, "POST", {
			descriptionToCompute: {
				type: "initial",
				identifier: "ri.foundry.main.dataset.orders:master",
			},
			resultQueryLimit: 1000,
		})
	).json();
	const response = await call(
		`/streaming-results/owning-rid/${ref.id.rid}/jobs/${job.jobSucceeded.jobId}/stream`,
	);
	expect(response.headers.get("content-type")).toBe("application/octet-stream");
	const result = await response.json();
	expect(result.resultSize).toBe(24);
	expect(result.columns).toHaveLength(7);
	expect(result.columnTypes).toHaveLength(7);
	expect(result.results[0]).toEqual(
		Array.from({ length: 24 }, (_value, index) => index + 1),
	);
	expect(result.results[result.columns.indexOf("status")][0]).toBe("delivered");
	expect(
		(
			await call(computation, "POST", {
				descriptionToCompute: { type: "filter" },
			})
		).status,
	).toBe(400);
	expect(
		(
			await call(
				`/streaming-results/owning-rid/wrong-owner/jobs/${job.jobSucceeded.jobId}/stream`,
			)
		).status,
	).toBe(404);
	const countJob = await (
		await call(
			`/results/v2/refs/${ref.id.rid}/nodes/${ref.head.id}/submit-on-board`,
			"POST",
			{},
		)
	).json();
	const count = await (
		await call(
			`/streaming-results/owning-rid/${ref.id.rid}/jobs/${countJob.main.jobSucceeded.jobId}/stream`,
		)
	).json();
	expect(count.columns).toEqual(["latitude_alias_count"]);
	expect(count.results).toEqual([[24]]);
});

test("dataset freshness turns updateable after committed source data changes", async () => {
	const path = await build([chartBoard]);
	const node = path.nodes[0];
	const request = {
		datasetUpdatableRequests: [{ refId: { rid: path.rid }, nodeId: { id: node } }],
	};
	expect(
		await (
			await call("/datasets/batch/refs/are-source-datasets-outdated", "POST", request)
		).json(),
	).toEqual([{ isUpdateable: false }]);
	const txn = transactions.find((item) => item.datasetRid === ORDERS);
	if (!txn) throw new Error("missing orders transaction");
	const original = txn.closedAt;
	txn.closedAt = new Date(Date.now() + 60_000).toISOString();
	try {
		const stale = await (
			await call(
				`/datasets/refs/${path.rid}/nodes/${node}/are-source-datasets-outdated`,
				"POST",
				{},
			)
		).json();
		expect(stale.isUpdateable).toBe(true);
		expect(stale.isReady).toBe(true);
		expect(stale.updateableSetDescriptions).toEqual([
			{ type: "initial", identifier: `${ORDERS}:master` },
		]);
		expect(
			(
				await call(
					`/datasets/refs/${path.rid}/nodes/${node}/update-outdated-datasets`,
					"PUT",
					{},
				)
			).status,
		).toBe(200);
		expect(
			await (
				await call("/datasets/batch/refs/are-source-datasets-outdated", "POST", request)
			).json(),
		).toEqual([{ isUpdateable: false }]);
	} finally {
		txn.closedAt = original;
	}
});

test("keep an active lock owned by its original session", async () => {
	const rid = `ri.contour.main.analysis.${crypto.randomUUID()}`;
	const lock = await (
		await call(`/lock/${rid}/session/first/acquire-analysis-lock`, "POST")
	).json();
	expect(lock.status).toBe("HELD_BY_USER");
	expect(lock.sessionId).toBe("first");
	expect(lock.hasSubscriber).toBe(false);
	const renewed = await (
		await call(`/lock/${rid}/session/first/acquire-analysis-lock`, "POST")
	).json();
	expect(renewed.sessionId).toBe("first");
	const competing = await (
		await call(`/lock/${rid}/session/second/acquire-analysis-lock`, "POST")
	).json();
	expect(competing.status).toBe("HELD_BY_USER");
	expect(competing.sessionId).toBe("first");
	const status = await (
		await call(`/lock/${rid}/get-analysis-lock-status`)
	).json();
	expect(status).toEqual({ type: "held", held: { owner: lock.owner } });
	const unwatched = await (
		await call(`/lock/${rid}/session/first/acquire-analysis-lock`, "POST")
	).json();
	expect(unwatched.hasSubscriber).toBe(false);
	await call(`/lock/${rid}/get-analysis-lock-status?waitForLock=true`);
	const watched = await (
		await call(`/lock/${rid}/session/first/acquire-analysis-lock`, "POST")
	).json();
	expect(watched.hasSubscriber).toBe(true);
	const free = await (
		await call(`/lock/ri.contour.main.analysis.${crypto.randomUUID()}/get-analysis-lock-status`)
	).json();
	expect(free).toEqual({ type: "available", available: {} });
});

test("parameters added to an analysis are active in the analysis response", async () => {
	const analysis = await (
		await call("/analyses/create-analysis/v3?name=Parameters", "POST")
	).json();
	const added = await (
		await call(`/analyses/${analysis.rid}/metadata/parameters/add`, "POST", {
			name: "region",
			defaultValue: "EU",
			type: "STRING",
		})
	).json();
	expect(added.parameters).toHaveLength(1);
	expect(added.parameters[0].active).toBe(true);
	const reloaded = await (await call(`/analyses/${analysis.rid}`)).json();
	expect(reloaded.parameters[0]).toMatchObject({
		name: "region",
		defaultValue: "EU",
		active: true,
	});
});

test("evaluate and refresh a filter, pivot and chart path using client board states", async () => {
	const boards = structuredClone(
		(await import("../../scripts/contour-app/orders-boards.json")).default,
	);
	const ref = await (
		await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders" })
	).json();
	const nodes: string[] = [];
	for (const board of boards) {
		const inserted = await (
			await call(`/refs/${ref.id.rid}/nodes`, "POST", board)
		).json();
		nodes.push(inserted.metadata.id.id);
	}
	const readJob = async (job: { jobSucceeded: { jobId: string } }) =>
		(
			await call(
				`/streaming-results/owning-rid/${ref.id.rid}/jobs/${job.jobSucceeded.jobId}/stream`,
			)
		).json();
	const pivot = await (
		await call(
			`/results/v2/refs/${ref.id.rid}/nodes/${nodes[1]}/submit-on-board`,
			"POST",
			{},
		)
	).json();
	const expected = [
		[1, 2, 3, 4, 7, 8, 10, 11, 12, 13, 14, 15],
		[2, 1, 2, 1, 1, 1, 2, 1, 1, 1, 1, 1],
	];
	expect((await readJob(pivot.main)).results).toEqual(expected);
	const response = await (
		await call(
			`/refs/v3/${ref.id.rid}/nodes/${nodes[1]}/board-response`,
			"POST",
			{},
		)
	).json();
	expect(
		response.board.latitudeSet.columns.map(
			(column: { identifier: string }) => column.identifier,
		),
	).toContain("customer_id");
	expect(
		response.board.childSetDescription.columns.map(
			(column: { identifier: string }) => column.identifier,
		),
	).toEqual(["[customer_id]", "[count]"]);
	const chartRequest = {
		descriptionToCompute: {
			type: "aggregate",
			baseSet: { type: "parentPlaceholder" },
			groupBy: [
				{ alias: "[customer_id]", columnInfo: { identifier: "[customer_id]" } },
			],
			aggregates: [
				{
					alias: "sum_[count]",
					column: { identifier: "[count]" },
					type: "SUM",
				},
			],
		},
		limit: 1000,
	};
	const chart = await (
		await call(
			`/results/v2/v2/refs/${ref.id.rid}/nodes/${nodes[2]}/compute-custom`,
			"POST",
			chartRequest,
		)
	).json();
	expect((await readJob(chart)).results).toEqual(expected);
	const permission = await (
		await call(
			`/export/v2/refs/${ref.id.rid}/nodes/${nodes[2]}/checkPermission`,
		)
	).json();
	expect(permission.type).toBe("permissionGranted");
	const freshness = await (
		await call("/datasets/batch/refs/are-source-datasets-outdated", "POST", {
			datasetUpdatableRequests: nodes.map((id) => ({
				refId: ref.id,
				nodeId: { id },
			})),
		})
	).json();
	expect(freshness).toEqual(nodes.map(() => ({ isUpdateable: false })));
	const state = boards[0].boardState;
	if (!("filterGroup" in state) || !state.filterGroup)
		throw new Error("Missing filter fixture");
	state.filterGroup.filterTypes[0].terms[0].value = "shipped";
	const changed = await (
		await call(`/refs/${ref.id.rid}/nodes/${nodes[0]}/state`, "PUT", { state })
	).json();
	expect(changed.metadata.fromNodeId.id).toBe(nodes[0]);
	expect(changed.metadata.toNodeId.id).not.toBe(nodes[0]);
	const updatedChart = await (
		await call(
			`/results/v2/v2/refs/${ref.id.rid}/nodes/${changed.ref.head.id}/compute-custom`,
			"POST",
			chartRequest,
		)
	).json();
	expect((await readJob(updatedChart)).results).toEqual([
		[5, 12],
		[2, 1],
	]);
	const snapshots = await (
		await call(`/refs/${ref.id.rid}/nodes/${changed.ref.head.id}/board`)
	).json();
	expect(snapshots.snapshots[3].boardViewState).toEqual(
		boards[2].boardViewState,
	);
});

const ORDERS = "ri.foundry.main.dataset.orders";

const orderRows = (() => {
	const [header, ...lines] = (filesOf(ORDERS)[0]?.content ?? "")
		.trim()
		.split("\n");
	const names = header.split(",");
	return lines.map((line) => {
		const cells = line.split(",");
		return Object.fromEntries(
			names.map((name, index) => [
				name,
				[
					"order_id",
					"customer_id",
					"product_id",
					"quantity",
					"unit_price",
				].includes(name)
					? Number(cells[index])
					: cells[index],
			]),
		) as Record<string, any>;
	});
})();

const column = (identifier: string, type = "STRING") => ({
	"@class": "latitude.api.column.basic.BasicColumnInfoV2",
	identifier,
	name: identifier,
	icon: "",
	attributes: ["selectable"],
	fieldType: { foundryFieldType: type },
	dataType: type.toLowerCase(),
	type,
	joinMetadataList: [],
});

const alpha = (
	name: string,
	terms: unknown[],
	extra: Record<string, unknown> = {},
) => ({
	columns: [column(name)],
	contains: false,
	isCaseSensitive: true,
	isWildcardEscapeEnabled: false,
	terms: terms.map((value) =>
		typeof value === "string" ? { type: "concrete", value } : value,
	),
	type: "alpha-filter",
	wildcard: false,
	...extra,
});

const filterBoard = (
	filters: unknown[],
	extra: Record<string, unknown> = {},
) => ({
	boardType: "filter",
	boardState: {
		"@type": "FilterBoardStateV2",
		filterGroup: {
			filterTypes: filters,
			operation: "ALL",
			type: "filter-group",
		},
		inverted: false,
		selectDistinct: false,
		isDisabled: false,
		...extra,
	},
	boardViewState: null,
});

const pivotBoard = (
	rows: unknown[],
	columns: unknown[],
	aggregates: [string, unknown?][],
	extra: Record<string, unknown> = {},
) => ({
	boardType: "pivot-table",
	boardState: {
		"@type": "PivotTableBoardStateV2",
		aggregates: aggregates.map(([type, target]) => ({
			"@type": "PivotTableAggregateInfoV1",
			aggregateTitle: "AGG_TYPE_OF_COL_NAME",
			column: target ?? null,
			type,
		})),
		childSetMode: "PIVOT_DATA",
		columnAggregates: columns,
		computeGrandTotals: false,
		computeRowTotals: false,
		computeRowSubtotals: false,
		displayStyle: "VALUE",
		inverted: false,
		rowAggregates: rows,
		selected: [],
		isDisabled: false,
		...extra,
	},
	boardViewState: null,
});

const chartBoard = {
	boardType: "custom",
	boardState: {
		"@type": "CustomBoardStateV1",
		childSetDescription: { type: "parentPlaceholder" },
		columnsUsedByBoard: [],
		customBoardId: "chart",
		externalSetsByName: { layerDataSources: {} },
		internalState: {
			childSetMode: "PARENT_DATA",
			layers: [],
			version: "4.0.0",
		},
	},
	boardViewState: null,
};

type Table = { columns: string[]; results: unknown[][]; resultSize: number };

const build = async (boards: unknown[], dataset = ORDERS) => {
	const ref = await (await call("/refs", "POST", { id: dataset })).json();
	const nodes: string[] = [];
	for (const board of boards) {
		const inserted = await (
			await call(`/refs/${ref.id.rid}/nodes`, "POST", board)
		).json();
		nodes.push(inserted.metadata.id.id);
	}
	const rid: string = ref.id.rid;
	const stream = async (job: { jobSucceeded: { jobId: string } }) =>
		(
			await call(
				`/streaming-results/owning-rid/${rid}/jobs/${job.jobSucceeded.jobId}/stream`,
			)
		).json();
	const submit = async (node: string, body: unknown = {}) => {
		const response = await call(
			`/results/v2/refs/${rid}/nodes/${node}/submit-on-board`,
			"POST",
			body,
		);
		const jobs = await response.json();
		return Object.fromEntries(
			await Promise.all(
				Object.entries<any>(jobs).map(async ([key, job]) => [
					key,
					await stream(job.main ?? job),
				]),
			),
		) as Record<string, Table>;
	};
	const compute = async (
		node: string,
		description: unknown,
		body: Record<string, unknown> = {},
	) => {
		const response = await call(
			`/results/v2/v2/refs/${rid}/nodes/${node}/compute-custom`,
			"POST",
			{ descriptionToCompute: description, limit: 1000, ...body },
		);
		expect(response.status).toBe(200);
		return (await stream(await response.json())) as Table;
	};
	return { rid, nodes, submit, compute };
};

const rowsOf = (result: Table) =>
	Array.from({ length: result.results[0]?.length ?? 0 }, (_value, row) =>
		Object.fromEntries(
			result.columns.map((name, index) => [name, result.results[index][row]]),
		),
	);

const pivotCount = async (
	filters: unknown[],
	extra: Record<string, unknown> = {},
	body: unknown = {},
) => {
	const path = await build([
		filterBoard(filters, extra),
		pivotBoard([], [], [["COUNT"]]),
	]);
	const result = await path.submit(path.nodes[1], body);
	return result.main.results[0][0] as number;
};

const status = (value: string) =>
	orderRows.filter((row) => row.status === value).length;

const dayOf = (row: Record<string, any>) => row.ordered_at.slice(0, 10);

const localDay = (ms: number | string, timeZone: string) =>
	new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(ms));

test("filter text, wildcard, regex, null and inverted conditions on orders", async () => {
	expect(await pivotCount([alpha("status", ["delivered", "shipped"])])).toBe(
		status("delivered") + status("shipped"),
	);
	expect(
		await pivotCount([
			alpha("status", ["DELIVERED"], { isCaseSensitive: false }),
		]),
	).toBe(status("delivered"));
	expect(await pivotCount([alpha("status", ["DELIVERED"])])).toBe(0);
	expect(
		await pivotCount([alpha("status", ["liver"], { contains: true })]),
	).toBe(status("delivered"));
	expect(
		await pivotCount([alpha("status", ["ship*"], { wildcard: true })]),
	).toBe(status("shipped"));
	expect(
		await pivotCount([alpha("status", ["?laced"], { wildcard: true })]),
	).toBe(status("placed"));
	expect(
		await pivotCount([
			alpha("status", ["liver"], { wildcard: true, contains: true }),
		]),
	).toBe(status("delivered"));
	expect(
		await pivotCount([
			{
				columns: [column("status")],
				regex: { type: "concrete", value: "^(ret|can)" },
				type: "regex-filter",
			},
		]),
	).toBe(status("returned") + status("cancelled"));
	expect(
		await pivotCount([alpha("status", ["delivered"])], { inverted: true }),
	).toBe(orderRows.length - status("delivered"));
	expect(
		await pivotCount([
			{
				column: column("status"),
				removeNull: true,
				treatEmptyStringAsNull: true,
				type: "null-filter",
			},
		]),
	).toBe(orderRows.length);
	expect(
		await pivotCount([
			{ column: column("status"), removeNull: false, type: "null-filter" },
		]),
	).toBe(0);
});

test("filter numeric and date conditions on orders", async () => {
	const numeric = (comparison: string, value: number) => ({
		column: column("quantity", "INTEGER"),
		comparison,
		type: "numeric-filter-v2",
		values: [{ type: "concrete", value }],
	});
	expect(await pivotCount([numeric("GREATER_THAN", 1)])).toBe(
		orderRows.filter((row) => row.quantity > 1).length,
	);
	expect(await pivotCount([numeric("NOT_EQUAL", 1)])).toBe(
		orderRows.filter((row) => row.quantity !== 1).length,
	);
	expect(
		await pivotCount([
			{
				column: column("unit_price", "DOUBLE"),
				lowerComparison: "GREATER_THAN_EQUAL",
				lowerValue: { value: 20 },
				upperComparison: "LESS_THAN",
				upperValue: { value: 100 },
				type: "numeric-range-filter",
			},
		]),
	).toBe(
		orderRows.filter((row) => row.unit_price >= 20 && row.unit_price < 100)
			.length,
	);
	const date = (comparison: string, left: string, right?: string) => ({
		column: column("ordered_at", "TIMESTAMP"),
		comparison,
		left: { type: "concrete", value: left },
		...(right ? { right: { type: "concrete", value: right } } : {}),
		type: "date-filter",
	});
	const within = (predicate: (day: string) => boolean) =>
		orderRows.filter((row) => predicate(dayOf(row))).length;
	expect(await pivotCount([date("ON", "2026-10-02")])).toBe(
		within((day) => day === "2026-10-02"),
	);
	expect(await pivotCount([date("AFTER", "2026-10-20")])).toBe(
		within((day) => day >= "2026-10-20"),
	);
	expect(await pivotCount([date("AFTER_EXCLUSIVE", "2026-10-20")])).toBe(
		within((day) => day > "2026-10-20"),
	);
	expect(await pivotCount([date("BEFORE", "2026-10-05")])).toBe(
		within((day) => day <= "2026-10-05"),
	);
	expect(await pivotCount([date("BEFORE_EXCLUSIVE", "2026-10-05")])).toBe(
		within((day) => day < "2026-10-05"),
	);
	expect(await pivotCount([date("BETWEEN", "2026-10-05", "2026-10-07")])).toBe(
		within((day) => day >= "2026-10-05" && day <= "2026-10-07"),
	);
	expect(await pivotCount([date("AFTER", "2026-10-20T12:00:00.000Z")])).toBe(
		orderRows.filter((row) => row.ordered_at >= "2026-10-20T12:00:00Z").length,
	);
	const zoned = {
		...date("ON", "2026-10-03"),
		column: {
			"@class": "latitude.api.column.time.TimeBucketColumnInfoV1",
			column: column("ordered_at", "TIMESTAMP"),
			functionTitle: "GET_NAME",
			timeBucket: "DAY",
			timeZone: "Asia/Tokyo",
		},
	};
	expect(await pivotCount([zoned])).toBe(
		orderRows.filter(
			(row) => localDay(row.ordered_at, "Asia/Tokyo") === "2026-10-03",
		).length,
	);
});

test("filter with parameters resolved from the request", async () => {
	const parameterized = alpha("status", [
		{ type: "simple", parameterId: "status-parameter" },
	]);
	expect(
		await pivotCount(
			[parameterized],
			{},
			{ parameterMap: { parameters: { "status-parameter": "delivered" } } },
		),
	).toBe(status("delivered"));
	expect(
		await pivotCount(
			[parameterized],
			{},
			{
				parameterMap: {
					parameters: { "status-parameter": ["shipped", "placed"] },
				},
			},
		),
	).toBe(status("shipped") + status("placed"));
});

test("pivot with column values, grand totals, row totals and subtotals", async () => {
	const path = await build([
		pivotBoard(
			[column("status"), column("product_id", "INTEGER")],
			[column("quantity", "INTEGER")],
			[["SUM", column("unit_price", "DOUBLE")], ["COUNT"]],
			{
				computeGrandTotals: true,
				computeRowTotals: true,
				computeRowSubtotals: true,
			},
		),
	]);
	const result = await path.submit(path.nodes[0]);
	expect(Object.keys(result).sort()).toEqual(
		[
			"histogram",
			"histogramSubtotals_0",
			"histogramTotal",
			"main",
			"subtotals_0",
			"total",
		].sort(),
	);
	const quantities = [...new Set(orderRows.map((row) => row.quantity))].sort(
		(a, b) => a - b,
	);
	expect(result.main.columns).toEqual([
		"[status]",
		"[product_id]",
		...quantities.flatMap((quantity) => [
			`[${quantity}, sum_of_unit_price]`,
			`[${quantity}, count]`,
		]),
	]);
	const [first] = rowsOf(result.main);
	const sample = orderRows.filter(
		(row) =>
			row.status === first["[status]"] &&
			row.product_id === first["[product_id]"],
	);
	expect(first[`[${sample[0].quantity}, count]`]).toBe(
		sample.filter((row) => row.quantity === sample[0].quantity).length,
	);
	const [grand] = rowsOf(result.total);
	for (const quantity of quantities) {
		const rows = orderRows.filter((row) => row.quantity === quantity);
		expect(grand[`[${quantity}, count]`]).toBe(rows.length);
		expect(grand[`[${quantity}, sum_of_unit_price]`] as number).toBeCloseTo(
			rows.reduce((sum, row) => sum + row.unit_price, 0),
			6,
		);
	}
	const statuses = [...new Set(orderRows.map((row) => row.status))].sort();
	expect(rowsOf(result.subtotals_0).map((row) => row["[status]"])).toEqual(
		statuses,
	);
	expect(result.subtotals_0.columns).not.toContain("[product_id]");
	expect(
		rowsOf(result.histogram).reduce(
			(sum, row) => sum + (row["[count]"] as number),
			0,
		),
	).toBe(orderRows.length);
	expect(rowsOf(result.histogramTotal)[0]["[count]"]).toBe(orderRows.length);
	expect(result.histogramSubtotals_0.columns).toEqual([
		"[status]",
		"[sum_of_unit_price]",
		"[count]",
	]);
});

test("chart buckets numeric, time and ordinal columns with time zones", async () => {
	const path = await build([chartBoard]);
	const node = path.nodes[0];
	const aggregate = (groupBy: unknown) => ({
		type: "aggregate",
		baseSet: { type: "parentPlaceholder" },
		groupBy: [{ alias: "bucket", columnInfo: groupBy }],
		aggregates: [{ alias: "orders", type: "COUNT" }],
	});
	const timeColumn = (timeBucket: string, timeZone: string) => ({
		"@class": "latitude.api.column.time.TimeBucketColumnInfoV1",
		column: column("ordered_at", "TIMESTAMP"),
		functionTitle: "GET_NAME",
		timeBucket,
		timeZone,
	});
	for (const zone of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
		const result = rowsOf(
			await path.compute(node, aggregate(timeColumn("DAY", zone))),
		);
		const expected = new Map<string, number>();
		for (const row of orderRows) {
			const key = localDay(row.ordered_at, zone);
			expected.set(key, (expected.get(key) ?? 0) + 1);
		}
		expect(result.length).toBe(expected.size);
		for (const row of result)
			expect(row.orders).toBe(
				expected.get(localDay(row.bucket as number, zone)) as number,
			);
	}
	expect(
		rowsOf(await path.compute(node, aggregate(timeColumn("MONTH", "UTC")))),
	).toEqual([{ bucket: Date.UTC(2026, 9, 1), orders: orderRows.length }]);
	const hours = rowsOf(
		await path.compute(
			node,
			aggregate(timeColumn("HOUR_OF_DAY", "Asia/Tokyo")),
		),
	);
	const tokyoHours = new Map<number, number>();
	for (const row of orderRows) {
		const hour = (new Date(row.ordered_at).getUTCHours() + 9) % 24;
		tokyoHours.set(hour, (tokyoHours.get(hour) ?? 0) + 1);
	}
	expect(
		Object.fromEntries(hours.map((row) => [row.bucket, row.orders])),
	).toEqual(Object.fromEntries(tokyoHours));
	const weeks = rowsOf(
		await path.compute(
			node,
			aggregate(timeColumn("WEEK_STARTING_MONDAY", "UTC")),
		),
	);
	for (const row of weeks)
		expect(new Date(row.bucket as number).getUTCDay()).toBe(1);
	expect(weeks.reduce((sum, row) => sum + (row.orders as number), 0)).toBe(
		orderRows.length,
	);
	const numeric = rowsOf(
		await path.compute(
			node,
			aggregate({
				"@class":
					"latitude.api.column.numericrange.NumericRangeBucketColumnInfoV1",
				column: column("unit_price", "DOUBLE"),
				min: 0,
				max: 200,
				numBuckets: 4,
				returnDetailedBucketInformation: false,
			}),
		),
	);
	for (const row of numeric) {
		const start = row.bucket as number;
		expect(row.orders).toBe(
			orderRows.filter(
				(order) => order.unit_price >= start && order.unit_price < start + 50,
			).length,
		);
	}
	const [stats] = rowsOf(
		await path.compute(node, {
			type: "aggregate",
			baseSet: { type: "parentPlaceholder" },
			groupBy: [],
			aggregates: [
				{ alias: "mean", column: column("unit_price", "DOUBLE"), type: "MEAN" },
				{ alias: "distinct", column: column("status"), type: "COUNT_DISTINCT" },
				{ alias: "min", column: column("quantity", "INTEGER"), type: "MIN" },
				{ alias: "nulls", column: column("status"), type: "NULL_COUNT" },
			],
		}),
	);
	expect(stats.mean as number).toBeCloseTo(
		orderRows.reduce((sum, row) => sum + row.unit_price, 0) / orderRows.length,
		6,
	);
	expect(stats.distinct).toBe(new Set(orderRows.map((row) => row.status)).size);
	expect(stats.min).toBe(1);
	expect(stats.nulls).toBe(0);
});

test("run filter, pivot and chart as one path", async () => {
	const delivered = orderRows.filter((row) => row.status === "delivered");
	const path = await build([
		filterBoard([alpha("status", ["delivered"])]),
		pivotBoard([column("customer_id", "INTEGER")], [], [["COUNT"]]),
		chartBoard,
	]);
	const pivot = rowsOf((await path.submit(path.nodes[1])).main);
	const expected = new Map<number, number>();
	for (const row of delivered)
		expected.set(row.customer_id, (expected.get(row.customer_id) ?? 0) + 1);
	expect(pivot).toEqual(
		[...expected.entries()]
			.sort((a, b) => a[0] - b[0])
			.map(([id, count]) => ({ "[customer_id]": id, "[count]": count })),
	);
	const chart = rowsOf(
		await path.compute(path.nodes[2], {
			type: "aggregate",
			baseSet: { type: "parentPlaceholder" },
			groupBy: [
				{ alias: "orders per customer", columnInfo: { identifier: "[count]" } },
			],
			aggregates: [{ alias: "customers", type: "COUNT" }],
		}),
	);
	const histogram = new Map<number, number>();
	for (const count of expected.values())
		histogram.set(count, (histogram.get(count) ?? 0) + 1);
	expect(chart).toEqual(
		[...histogram.entries()]
			.sort((a, b) => a[0] - b[0])
			.map(([count, customers]) => ({
				"orders per customer": count,
				customers,
			})),
	);
});

test("remove and rename columns apply and unsupported boards fail loudly", async () => {
	const ref = await (
		await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders" })
	).json();
	const add = async (boardType: string, boardState: unknown) =>
		(
			await (
				await call(`/refs/${ref.id.rid}/nodes`, "POST", {
					parentId: { id: ref.head.id },
					boardType,
					boardState,
				})
			).json()
		).metadata.id.id as string;
	const run = async (nodeId: string) => {
		const submitted = await call(
			`/results/v2/refs/${ref.id.rid}/nodes/${nodeId}/submit-on-board`,
			"POST",
			{},
		);
		if (submitted.status !== 200) return submitted;
		const job = await submitted.json();
		return (
			await call(
				`/streaming-results/owning-rid/${ref.id.rid}/jobs/${job.main.jobSucceeded.jobId}/stream`,
			)
		).json();
	};
	const removed = await add("remove-columns", {
		"@type": "RemoveColumnsBoardStateV2",
		columns: ["status", "unit_price"],
		selectDistinct: false,
	});
	const afterRemove = await run(removed);
	expect(afterRemove.columns).toEqual([
		"order_id",
		"customer_id",
		"product_id",
		"quantity",
		"ordered_at",
	]);
	const renamed = await add("rename-column", {
		"@type": "RenameColumnBoardStateV1",
		column: "quantity",
		newName: "qty",
	});
	const afterRename = await run(renamed);
	expect(afterRename.columns).toContain("qty");
	expect(afterRename.columns).not.toContain("quantity");
	expect(afterRename.resultSize).toBe(24);
	const unconfigured = await add("expression", {
		"@type": "ExpressionBoardStateV4",
		action: "ADD_NEW_COLUMN",
		expressions: [],
	});
	expect((await run(unconfigured)).resultSize).toBe(24);
	const configured = await add("expression", {
		"@type": "ExpressionBoardStateV4",
		action: "ADD_NEW_COLUMN",
		expressions: [{ newColumnIdentifier: "x", expression: "1" }],
	});
	const exprResult = await run(configured);
	expect(exprResult.columns).toContain("x");
	expect(exprResult.resultSize).toBe(24);
	const unsupportedBoard = await add("nonexistent-board", {
		"@type": "NonexistentBoardState",
		target: "foo",
	});
	expect(((await run(unsupportedBoard)) as Response).status).toBe(400);
});

test("copying an analysis clones its paths and parameters", async () => {
	const analysis = await (
		await call(
			"/analyses/create-analysis/v3?name=Source&parentFolderId=ri.compass.main.folder.proj-demo",
			"POST",
		)
	).json();
	const ref = await (
		await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders" })
	).json();
	await call(`/analyses/${analysis.rid}/metadata/refs`, "POST", {
		refId: ref.id.rid,
	});
	await call(`/analyses/${analysis.rid}/metadata/parameters/add`, "POST", {
		name: "status",
		type: "STRING",
	});
	const copied = await (
		await call(
			`/analyses/${analysis.rid}/copy?analysisRid=ri.contour.main.analysis.fixed-copy`,
			"POST",
			{ refsToCopy: null },
		)
	).json();
	expect(copied.newAnalysisId.rid).toBe("ri.contour.main.analysis.fixed-copy");
	const copy = copied.analysis;
	expect(copy.id.rid).toBe("ri.contour.main.analysis.fixed-copy");
	expect(
		resources.find((item) => item.rid === copy.id.rid)?.parent,
	).toBe(resources.find((item) => item.rid === analysis.rid)?.parent);
	expect(resources.some((item) => item.rid === copy.id.rid)).toBe(true);
	const url = new URL(
		`http://localhost/contour/api/analyses/${copy.id.rid}/metadata/name`,
	);
	const rename = await contour.handle({
		req: new Request(url, { method: "PUT", body: "Plain text name" }),
		url,
		path: url.pathname,
		method: "PUT",
		body: async () => ({}),
	});
	expect(((await (rename as Response).json()) as { name: string }).name).toBe(
		"Plain text name",
	);
	expect(resources.find((item) => item.rid === copy.id.rid)?.name).toBe(
		"Plain text name",
	);
	expect(copy.refs).toHaveLength(1);
	expect(copy.refs[0].rid).not.toBe(ref.id.rid);
	expect(copy.parameters.map((item: { name: string }) => item.name)).toEqual([
		"status",
	]);
	await call(`/refs/${copy.refs[0].rid}/nodes`, "POST", {
		boardType: "remove-columns",
		boardState: { columns: ["status"], selectDistinct: false },
	});
	const original = await (await call(`/refs/${ref.id.rid}/nodes`)).json();
	const cloned = await (await call(`/refs/${copy.refs[0].rid}/nodes`)).json();
	expect(original).toHaveLength(1);
	expect(cloned).toHaveLength(2);
});

test("search, shares, history and aggregate-field are served from the shared compass state", async () => {
	const shares = await (await call("/shares")).json();
	expect(shares).toEqual({ resources: [] });
	expect(await (await call("/shares/new")).json()).toBe(0);

	const found = await (
		await call("/search?limit=5&decoration=path", "POST", {
			text: "orders",
		})
	).json();
	expect(Array.isArray(found)).toBe(true);
	expect(found.length).toBeGreaterThan(0);
	expect(found.length).toBeLessThanOrEqual(5);
	for (const hit of found) {
		expect(hit.result.rid).toBeString();
		expect(hit.result.name.toLowerCase()).toContain("orders");
	}
	const none = await (
		await call("/search", "POST", { text: "zzz-no-such-resource" })
	).json();
	expect(none).toEqual([]);

	const aggregated = await (
		await call("/aggregate-field", "POST", {
			aggregateFields: ["RESOURCE_TYPE_FIELD", "TAGS_FIELD"],
		})
	).json();
	expect(aggregated.map((a: { aggregateField: string }) => a.aggregateField)).toEqual([
		"RESOURCE_TYPE_FIELD",
		"TAGS_FIELD",
	]);
	expect(Object.keys(aggregated[0].statistics).length).toBeGreaterThan(0);

	const rid = "ri.foundry.main.dataset.orders";
	await call(`/user-history/recently-viewed/${rid}`, "POST");
	const viewed = await (await call("/user-history/recently-viewed")).json();
	expect(viewed[0].rid).toBe(rid);
	expect(viewed[0].lastViewed).toBeString();
});

test("required parameters list the analysis parameters used by boards in the path", async () => {
	const analysis = await (
		await call("/analyses/create-analysis/v3?name=Params", "POST")
	).json();
	const add = async (name: string) =>
		(
			await (
				await call(`/analyses/${analysis.rid}/metadata/parameters/add`, "POST", {
					name,
					type: "string",
				})
			).json()
		).parameters.find((p: { name: string }) => p.name === name);
	const status = await add("status_param");
	const unused = await add("unused_param");
	const exprParam = await add("min_qty");
	const path = await build([
		filterBoard([
			alpha("status", [{ type: "simple", parameterId: status.id }]),
		]),
		{
			boardType: "expression",
			boardState: {
				"@type": "ExpressionBoardStateV4",
				action: "FILTER",
				expressions: [
					{ columnName: "x", expression: '"quantity" > $min_qty' },
				],
				localParametersInfo: [],
				localParametersMap: { parameters: {} },
			},
			boardViewState: null,
		},
	]);
	const refId = { rid: path.rid };
	const required = async (node: string, route = "required-parameters") =>
		(
			await call(`/analyses/${route}`, "POST", [
				{
					analysisRid: analysis.rid,
					refId,
					nodeId: node,
					includeBoardLocalParams: true,
				},
			])
		).json();
	const first = await required(path.nodes[0]);
	expect(first.map((p: { id: { id: string } }) => p.id.id)).toEqual([
		status.id.id,
	]);
	const second = await required(path.nodes[1]);
	expect(second.map((p: { id: { id: string } }) => p.id.id).sort()).toEqual(
		[status.id.id, exprParam.id.id].sort(),
	);
	expect(second.some((p: { id: { id: string } }) => p.id.id === unused.id.id)).toBe(
		false,
	);
	const byNode = await required(path.nodes[1], "required-parameters-by-node");
	expect(Object.keys(byNode)).toEqual([path.nodes[1]]);
	expect(byNode[path.nodes[1]]).toHaveLength(2);
});

test("pivot percent null with column values is computed per column combination", async () => {
	const events = "ri.foundry.main.dataset.events";
	const [header, ...lines] = (filesOf(events)[0]?.content ?? "")
		.trim()
		.split("\n");
	const names = header.split(",");
	const rows = lines.map((line) => {
		const cells = line.split(",");
		return Object.fromEntries(names.map((name, index) => [name, cells[index]]));
	});
	const path = await build(
		[
			pivotBoard(
				[column("page")],
				[column("event_type")],
				[["PERCENT_NULL", column("customer_id", "INTEGER")], ["COUNT"]],
				{ computeRowTotals: true },
			),
		],
		events,
	);
	const result = await path.submit(path.nodes[0]);
	const main = rowsOf(result.main);
	const home = main.find((row) => row["[page]"] === "/home");
	const homeRows = rows.filter((row) => row.page === "/home");
	const percent = (subset: typeof rows) =>
		(subset.filter((row) => row.customer_id === "").length * 100) /
		subset.length;
	const type = homeRows[0].event_type;
	expect(home?.[`[${type}, percent_null_of_customer_id]`] as number).toBeCloseTo(
		percent(homeRows.filter((row) => row.event_type === type)),
		6,
	);
	const other = main.find((row) => row["[page]"] === "/catalog");
	expect(other?.[`[${type}, percent_null_of_customer_id]`]).toBe(0);
	expect(other?.["[logout, percent_null_of_customer_id]"]).toBeNull();
	expect(other?.["[logout, count]"]).toBe(0);
	const [histogram] = rowsOf(result.histogram).filter(
		(row) => row["[page]"] === "/home",
	);
	expect(histogram["[percent_null_of_customer_id]"] as number).toBeCloseTo(
		percent(homeRows),
		6,
	);
});

test("pivot macro search filters aggregate metrics and evaluates expression aggregates", async () => {
	const analysis = await (
		await call("/analyses/create-analysis/v3?name=MacroAnalysis", "POST")
	).json();
	const ref = await (
		await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders" })
	).json();
	const nodeId = ref.head.id;

	const aggBoardState = {
		"@type": "ExpressionBoardStateV4",
		action: "AGGREGATE",
		expressions: [{ columnName: "total_price", expression: "SUM($price_col)" }],
		groupByExpressions: [],
		localParametersInfo: [
			{
				id: { id: "price_col" },
				name: "unit_price",
				type: "COLUMN",
				description: "Numeric column to sum",
			},
		],
		localParametersMap: { parameters: {} },
	};
	const createdAgg = await (
		await call("/macros/v3/create", "POST", {
			analysisRid: { rid: analysis.rid },
			refId: { rid: ref.id.rid },
			startId: { id: nodeId },
			endId: { id: nodeId },
			ephemeralBoardStatesByNodeId: { [nodeId]: aggBoardState },
			inputParametersByBoard: { [nodeId]: ["price_col"] },
			macroName: "sum_metric",
			macroDisplayName: "Sum Metric",
			macroDescription: "Sums a column",
			parameterMap: { parameters: {} },
			permissions: { shareMode: "EVERYONE", organizationRids: [] },
		})
	).json();
	expect(createdAgg.rid).toContain("ri.contour.main.macro.");

	const createdNonAgg = await (
		await call("/macros/v3/create", "POST", {
			analysisRid: { rid: analysis.rid },
			refId: { rid: ref.id.rid },
			startId: { id: nodeId },
			endId: { id: nodeId },
			ephemeralBoardStatesByNodeId: {
				[nodeId]: {
					"@type": "ExpressionBoardStateV4",
					action: "ADD_NEW_COLUMN",
					expressions: [{ columnName: "x", expression: "1" }],
					groupByExpressions: [],
					localParametersInfo: [],
				},
			},
			macroName: "add_col_macro",
			macroDisplayName: "Add Column Macro",
		})
	).json();

	const uniqueCheck = await (
		await call("/macros/v3/unique-name/sum_metric")
	).json();
	expect(uniqueCheck).toBe(false);

	const pivotMacros = await (
		await call("/macros/v3/search", "POST", {
			"filter-type": "and",
			filters: [
				{ "filter-type": "latest-versions-only" },
				{ "filter-type": "aggregate-metric-only" },
			],
		})
	).json();
	expect(pivotMacros.map((m: { name: string }) => m.name)).toContain(
		"sum_metric",
	);
	expect(pivotMacros.map((m: { name: string }) => m.name)).not.toContain(
		"add_col_macro",
	);

	const macroEntry = pivotMacros.find(
		(m: { rid: { rid: string } }) => m.rid.rid === createdAgg.rid,
	);
	const segment = await (
		await call(`/segments/${macroEntry.segmentRid.rid}`)
	).json();
	expect(segment.nodes).toHaveLength(1);
	expect(segment.nodes[0].state["@type"]).toBe("ExpressionBoardStateV4");
	expect(segment.nodes[0].state.expressions[0].expression).toBe(
		"SUM($price_col)",
	);

	await call("/macros/v3/update", "POST", {
		rid: { rid: createdAgg.rid },
		displayName: "Updated Sum Metric",
	});
	const fetchedMacro = await (
		await call(`/macros/v3/${createdAgg.rid}`)
	).json();
	expect(fetchedMacro.displayName).toBe("Updated Sum Metric");

	const delRes = await call(`/macros/v3/${createdNonAgg.rid}`, "DELETE");
	expect(delRes.status).toBe(204);

	const pivotInsert = await (
		await call(`/refs/${ref.id.rid}/nodes?parentNodeId=${nodeId}`, "POST", {
			boardType: "pivot-table",
			boardState: {
				"@type": "PivotTableBoardStateV2",
				rowAggregates: [
					{
						"@class": "latitude.api.column.basic.BasicColumnInfoV2",
						identifier: "status",
						name: "status",
						dataType: "STRING",
					},
				],
				columnAggregates: [],
				aggregates: [
					{
						"@type": "PivotTableAggregateInfoStateExpressionV1",
						expressionName: fetchedMacro.displayName,
						columnName: "Total_Price",
						expression: segment.nodes[0].state.expressions[0].expression,
						parameters: segment.nodes[0].state.localParametersInfo,
						parameterMap: { parameters: { price_col: "unit_price" } },
					},
				],
				childSetMode: "PIVOT_DATA",
				computeGrandTotals: false,
				computeRowTotals: false,
				computeRowSubtotals: false,
				displayStyle: "VALUE",
			},
		})
	).json();
	const pivotNodeId = pivotInsert.metadata.id.id;
	const submit = await (
		await call(
			`/results/v2/refs/${ref.id.rid}/nodes/${pivotNodeId}/submit-on-board`,
			"POST",
			{},
		)
	).json();
	const stream = await (
		await call(
			`/streaming-results/owning-rid/${ref.id.rid}/jobs/${submit.main.jobSucceeded.jobId}/stream`,
		)
	).json();
	expect(stream.columns).toEqual(["[status]", "[no_op_of_Total_Price]"]);
	const deliveredIdx = stream.results[0].indexOf("delivered");
	expect(deliveredIdx).toBeGreaterThanOrEqual(0);
	expect(Number(stream.results[1][deliveredIdx])).toBeGreaterThan(0);
});

test("export file creation, download, dashboard export and dataset saving and update endpoints", async () => {
	const analysis = await (
		await call("/analyses/create-analysis/v3?name=ExportAndSave", "POST")
	).json();
	const ref = await (
		await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders" })
	).json();
	await call(`/analyses/${analysis.rid}/metadata/refs`, "POST", {
		refId: ref.id.rid,
	});
	const filterInsert = await (
		await call(
			`/refs/${ref.id.rid}/nodes?parentNodeId=${ref.head.id}`,
			"POST",
			{
				boardType: "filter",
				boardState: filterBoard([alpha("status", ["delivered"])]).boardState,
			},
		)
	).json();
	const filterNodeId = filterInsert.metadata.id.id;

	const perm = await (
		await call(
			`/export/v2/refs/${ref.id.rid}/nodes/${filterNodeId}/checkPermission`,
		)
	).json();
	expect(perm.type).toBe("permissionGranted");

	const createdExport = await (
		await call(
			`/export/v2/refs/${ref.id.rid}/nodes/${filterNodeId}/create-v3`,
			"POST",
			{
				exportType: "CSV",
				parameters: { parameters: {} },
				filters: null,
				boardStateOverrides: {},
				displayTimezone: "UTC",
			},
		)
	).json();
	expect(typeof createdExport.jobId).toBe("string");

	const exportStatus = await (
		await call(
			`/export/v2/CSV/refs/${ref.id.rid}/jobs/${createdExport.jobId}/status-v3`,
		)
	).json();
	expect(exportStatus.status).toBe("SUCCESS");

	const downloadRes = await call(
		`/export/CSV/jobs/${createdExport.jobId}/delivered_orders.csv/download/v2`,
	);
	expect(downloadRes.status).toBe(200);
	const csvText = await downloadRes.text();
	const csvLines = csvText.trim().split("\n");
	const expectedDelivered = orderRows.filter((r) => r.status === "delivered");
	expect(csvLines[0]).toBe(
		"order_id,customer_id,product_id,quantity,unit_price,ordered_at,status",
	);
	expect(csvLines).toHaveLength(expectedDelivered.length + 1);

	const dashExportRid = await (
		await call(`/dashboard/export/${analysis.rid}`, "POST", {
			type: "pdfV1",
			pdfV1: {
				orientation: "LANDSCAPE",
				overrides: {
					boardStateOverrides: {},
					parameterMap: { parameters: {} },
				},
				timezone: "UTC",
			},
		})
	).json();
	expect(dashExportRid).toContain("ri.contour.main.dashboard-export.");
	const dashExportCfg = await (
		await call(`/dashboard/export/configuration/${dashExportRid}`)
	).json();
	expect(dashExportCfg.type).toBe("pdfV1");
	expect(dashExportCfg.pdfV1.orientation).toBe("LANDSCAPE");

	const canSave = await (
		await call(
			`/datasets/refs/${ref.id.rid}/nodes/${filterNodeId}/can-save-as-dataset`,
			"POST",
			{ parameters: {} },
		)
	).json();
	expect(canSave.isSaveable).toBe(true);

	const savingInfo = await (
		await call(
			`/datasets/refs/${ref.id.rid}/nodes/${filterNodeId}/dataset-saving-info`,
			"POST",
			{ parameters: {} },
		)
	).json();
	expect(savingInfo.canSaveNodeAsDataset.isSaveable).toBe(true);
	expect(savingInfo.refUsesProjectScope).toBe(false);

	const savedDs = await (
		await call(
			`/datasets/refs/${ref.id.rid}/nodes/${filterNodeId}/save-as-dataset-v1?analysisId=${analysis.rid}`,
			"PUT",
			{
				datasetName: "Delivered Orders Saved",
				folderRid: "ri.compass.main.folder.0",
				parameters: { parameters: {} },
				transformProfile: null,
			},
		)
	).json();
	expect(savedDs.datasetId.rid).toContain("ri.foundry.main.dataset.");
	expect(savedDs.branch).toBe("master");
	expect(savedDs.refId.rid).toBe(ref.id.rid);
	expect(await datasetCode(savedDs.datasetId.rid, ["master"])).toEqual({ type: "contour", contour: { branch: "master" } });

	const fetchedSaved = await (
		await call(`/datasets/refs/${ref.id.rid}/saved-dataset`)
	).json();
	expect(fetchedSaved.datasetId.rid).toBe(savedDs.datasetId.rid);

	const batchSaved = await (
		await call("/datasets/batch/refs/saved-dataset", "POST", [ref.id])
	).json();
	expect(batchSaved).toHaveLength(1);
	expect(batchSaved[0].datasetId.rid).toBe(savedDs.datasetId.rid);

	const previewSaved = await (
		await call(
			`/dataset-preview/v2/${savedDs.datasetId.rid}/branches/master/async`,
		)
	).json();
	expect(previewSaved.type).toBe("success");
	expect(previewSaved.success.rows).toHaveLength(expectedDelivered.length);

	const updatedSaved = await (
		await call(
			`/datasets/refs/${ref.id.rid}/nodes/${ref.head.id}/dynamic/update-saved-dataset?analysisId=${analysis.rid}`,
			"PUT",
			{ parameters: { parameters: {} } },
		)
	).json();
	expect(updatedSaved.datasetId.rid).toBe(savedDs.datasetId.rid);
	expect(updatedSaved.nodeId.id).toBe(ref.head.id);

	const previewAfterUpdate = await (
		await call(
			`/dataset-preview/v2/${savedDs.datasetId.rid}/branches/master/async`,
		)
	).json();
	expect(previewAfterUpdate.success.rows).toHaveLength(orderRows.length);

	const v2Update = await (
		await call(
			`/datasets/v2/refs/${ref.id.rid}/nodes/${filterNodeId}/update-outdated-datasets`,
			"PUT",
		)
	).json();
	expect(v2Update.updated).toBe(true);
	expect(v2Update.updatedRef.id.rid).toBe(ref.id.rid);
	expect(v2Update.updatedDownstreamRefs).toEqual({ refToNodeMap: {} });

	const analysisUpdate = await (
		await call(`/datasets/analysis/${analysis.rid}`, "POST")
	).json();
	expect(Array.isArray(analysisUpdate)).toBe(true);
	expect(analysisUpdate[0].id.rid).toBe(ref.id.rid);

	const tryUpdate = await (
		await call(
			`/datasets/analysis/${analysis.rid}/session/sess-1/try-update-outdated-datasets`,
			"POST",
		)
	).json();
	expect(tryUpdate.type).toBe("updatedAnalysis");
	expect(tryUpdate.updatedAnalysis.refs[0].id).toBe(ref.id.rid);

	await call(`/datasets/analysis/${analysis.rid}/enable-project-scope`, "PUT");
	const usesScope = await (
		await call(`/datasets/analysis/${analysis.rid}/uses-project-scope`)
	).json();
	expect(usesScope).toBe(true);

	const upstream = await (
		await call("/datasets/get-latest-upstream-transactions", "POST", {
			nodeIds: [{ refRid: ref.id, nodeId: { id: filterNodeId } }],
		})
	).json();
	expect(upstream).toEqual({ boardStateOverrides: {} });
});



test("dashboard cells and tab layout saved by the client persist and are cloned by copy", async () => {
	const analysis = await (
		await call("/analyses/create-analysis/v3?name=Dash", "POST")
	).json();
	const ref = await (
		await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders" })
	).json();
	await call(`/analyses/${analysis.rid}/metadata/refs`, "POST", {
		refId: ref.id.rid,
	});
	const cellId = "cell-1";
	const tabId = "tab-1";
	const saved = await (
		await call(`/dashboard/${analysis.rid}/session/s1`, "POST", {
			boardCells: {
				[cellId]: {
					id: cellId,
					changeId: ref.head.id,
					refRid: ref.id.rid,
				},
			},
			textCells: {},
			layout: { rows: [] },
			versionedLayout: {
				type: "v1",
				v1: {
					tabOrder: [tabId],
					tabs: {
						[tabId]: {
							id: tabId,
							rows: [
								{
									type: "boardRow",
									boardRow: { id: "row-1", ids: [cellId], heightPixels: 400 },
								},
							],
						},
					},
				},
			},
		})
	).json();
	expect(saved.version).toBe(1);
	const read = await (
		await call(`/dashboard/${analysis.rid}/session/s1`)
	).json();
	expect(read.dashboard.boardCells[cellId].refRid).toBe(ref.id.rid);
	expect(read.dashboard.versionedLayout.v1.tabOrder).toEqual([tabId]);
	expect(read.currentNodes).toHaveLength(1);
	expect(read.currentNodes[0].refRid).toBe(ref.id.rid);
	const copied = await (
		await call(`/analyses/${analysis.rid}/copy`, "POST", { refsToCopy: null })
	).json();
	const cloned = await (
		await call(`/dashboard/${copied.newAnalysisId.rid}/session/s2`)
	).json();
	expect(cloned.dashboard.versionedLayout.v1.tabOrder).toEqual([tabId]);
	expect(Object.keys(cloned.dashboard.boardCells)).toEqual([cellId]);
	expect(cloned.dashboard.boardCells[cellId].refRid).not.toBe(ref.id.rid);
	expect(cloned.currentNodes.map((n: { refRid: string }) => n.refRid)).toContain(
		cloned.dashboard.boardCells[cellId].refRid,
	);
});

const withBranch = async (
	id: string,
	parent: string,
	content: string | null,
	run: () => Promise<void>,
) => {
	const branch = {
		id,
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid: ORDERS,
		parentBranchId: parent,
		createdAt: new Date().toISOString(),
	};
	const txn = {
		rid: `ri.foundry.main.transaction.${crypto.randomUUID()}`,
		datasetRid: ORDERS,
		branchId: id,
		status: "COMMITTED" as const,
		type: "SNAPSHOT" as const,
		startedAt: new Date().toISOString(),
		closedAt: new Date().toISOString(),
	};
	branches.push(branch);
	if (content !== null) {
		transactions.push(txn);
		files.push({
			path: "orders.csv",
			datasetRid: ORDERS,
			transactionRid: txn.rid,
			sizeBytes: content.length,
			content,
		});
	}
	try {
		await run();
	} finally {
		branches.splice(branches.indexOf(branch), 1);
		const at = transactions.indexOf(txn);
		if (at >= 0) transactions.splice(at, 1);
		const file = files.findIndex((item) => item.transactionRid === txn.rid);
		if (file >= 0) files.splice(file, 1);
	}
};

const countOn = async (
	rid: string,
	node: string,
	body: Record<string, unknown> = {},
) => {
	const response = await call(
		`/results/v2/refs/${rid}/nodes/${node}/submit-on-board`,
		"POST",
		body,
	);
	expect(response.status).toBe(200);
	const job = await response.json();
	const stream = await (
		await call(
			`/streaming-results/owning-rid/${rid}/jobs/${job.main.jobSucceeded.jobId}/stream`,
		)
	).json();
	return stream.results[0][0] as number;
};

const branchCsv = [
	"order_id,customer_id,product_id,quantity,unit_price,ordered_at,status",
	"101,1,1,1,5.0,2026-01-01T00:00:00Z,delivered",
	"102,1,1,2,5.0,2026-01-02T00:00:00Z,placed",
	"103,2,1,3,5.0,2026-01-03T00:00:00Z,placed",
].join("\n");

test("compute a path on a dataset branch with its own data", async () => {
	await withBranch("dev", "master", branchCsv, async () => {
		const onDev = await (
			await call("/refs", "POST", { id: ORDERS, branch: "dev" })
		).json();
		const onMaster = await (
			await call("/refs", "POST", { id: ORDERS })
		).json();
		expect(await countOn(onDev.id.rid, onDev.head.id)).toBe(3);
		expect(await countOn(onMaster.id.rid, onMaster.head.id)).toBe(
			orderRows.length,
		);
		const resolved = await (
			await call(
				`/sets/v2/v2/refs/${onDev.id.rid}/nodes/${onDev.head.id}/get-resolved-set`,
				"POST",
				{
					setDescription: {
						type: "initial",
						identifier: `${ORDERS}:dev`,
					},
				},
			)
		).json();
		expect(resolved.branch).toBe("dev");
	});
});

test("a branch without its own commits reads its parent branch", async () => {
	await withBranch("empty-child", "master", null, async () => {
		const ref = await (
			await call("/refs", "POST", { id: ORDERS, branch: "empty-child" })
		).json();
		expect(await countOn(ref.id.rid, ref.head.id)).toBe(orderRows.length);
	});
	await withBranch("dev", "master", branchCsv, async () => {
		await withBranch("dev-child", "dev", null, async () => {
			const ref = await (
				await call("/refs", "POST", { id: ORDERS, branch: "dev-child" })
			).json();
			expect(await countOn(ref.id.rid, ref.head.id)).toBe(3);
		});
	});
});

test("an unknown branch is not found", async () => {
	const response = await call("/refs", "POST", {
		id: ORDERS,
		branch: "missing",
	});
	expect(response.status).toBe(404);
});

test("board state overrides replace the stored state on submit, compute and resolve", async () => {
	const filterNode = filterBoard([alpha("status", ["delivered"])]);
	const ref = await (await call("/refs", "POST", { id: ORDERS })).json();
	const inserted = await (
		await call(`/refs/${ref.id.rid}/nodes`, "POST", filterNode)
	).json();
	const node = inserted.metadata.id.id;
	const pivot = await (
		await call(
			`/refs/${ref.id.rid}/nodes?parentNodeId=${node}`,
			"POST",
			pivotBoard([], [], [["COUNT"]]),
		)
	).json();
	const pivotNode = pivot.metadata.id.id;
	const override = filterBoard([alpha("status", ["placed"])]).boardState;
	expect(await countOn(ref.id.rid, pivotNode)).toBe(status("delivered"));
	expect(
		await countOn(ref.id.rid, pivotNode, {
			boardStateOverrides: { [node]: override },
		}),
	).toBe(status("placed"));
	expect(
		await countOn(ref.id.rid, pivotNode, {
			boardStateOverrides: { [node]: { ...override, isDisabled: true } },
		}),
	).toBe(orderRows.length);

	const described = async (overrides: unknown) =>
		(
			await call(
				`/sets/v2/v2/refs/${ref.id.rid}/nodes/${node}`,
				"POST",
				overrides,
			)
		).json();
	const base = await described({});
	const overridden = await described({
		computationOverrides: {
			boardStateOverrides: { [node]: override },
			parameterMap: { parameters: {} },
		},
	});
	expect(JSON.stringify(overridden.plan.ops)).toContain("placed");
	expect(JSON.stringify(base.plan.ops)).toContain("delivered");

	const computed = await (
		await call(
			`/results/v2/v2/refs/${ref.id.rid}/nodes/${node}/compute-from-board`,
			"POST",
			{
				descriptionToCompute: overridden,
				resultQueryLimit: 1000,
				computationOverrides: {
					boardStateOverrides: {},
					parameterMap: { parameters: {} },
				},
			},
		)
	).json();
	const table = await (
		await call(
			`/streaming-results/owning-rid/${ref.id.rid}/jobs/${computed.jobSucceeded.jobId}/stream`,
		)
	).json();
	expect(table.resultSize).toBe(status("placed"));
});

test("expression-functions preference returns typed function descriptors for autocomplete", async () => {
	const response = await call("/preferences/expression-functions");
	expect(response.status).toBe(200);
	const functions = (await response.json()) as {
		name: string;
		numArgs: number;
		returnType: string;
		documentation: string;
	}[];
	expect(Array.isArray(functions)).toBe(true);
	expect(functions.length).toBeGreaterThan(50);
	const names = functions.map((fn) => fn.name);
	expect(names).toEqual(
		expect.arrayContaining([
			"avg",
			"coalesce",
			"concat",
			"count",
			"current_date",
			"date_diff",
			"floor",
			"lower",
			"max",
			"min",
			"round",
			"row_number",
			"sqrt",
			"sum",
			"upper",
		]),
	);
	for (const fn of functions) {
		expect(typeof fn.name).toBe("string");
		expect(Number.isInteger(fn.numArgs)).toBe(true);
		expect(fn.returnType).toBe(fn.returnType.toUpperCase());
		expect(typeof fn.documentation).toBe("string");
	}
	const byName = new Map(functions.map((fn) => [fn.name, fn]));
	expect(byName.get("sqrt")).toMatchObject({ numArgs: 1, returnType: "DOUBLE" });
	expect(byName.get("concat")).toMatchObject({ numArgs: -1, returnType: "STRING" });
	expect(byName.get("current_date")?.returnType).toBe("DATE");
});

test("ColumnStatsService computes column stats, enumerations and suggested values", async () => {
	const ref = await (await call("/refs", "POST", { id: ORDERS })).json();
	const refId = ref.id.rid;
	const nodeId = ref.head.id;

	const statsRes = await call(
		`/column-stats/v2/refs/${refId}/nodes/${nodeId}/stats`,
		"POST",
		{
			columns: ["quantity", "status", "ordered_at"],
			computationOverrides: {
				boardStateOverrides: {},
				parameterMap: { parameters: {} },
			},
		},
	);
	expect(statsRes.status).toBe(200);
	const statsJob = await statsRes.json();
	expect(statsJob.type).toBe("jobSucceeded");
	const statsPayload = await (
		await call(
			`/streaming-results/owning-rid/${refId}/jobs/${statsJob.jobSucceeded.jobId}/stream`,
		)
	).json();
	expect(statsPayload["@type"]).toBe("stats");
	expect(statsPayload.datasetStats.rowCount.exactValue.value).toBe(
		String(orderRows.length),
	);
	const qtyStats = statsPayload.datasetStats.columns.quantity;
	expect(qtyStats.type).toBe("numericColumnStats");
	expect(Number(qtyStats.numericColumnStats.min.exactValue.value)).toBeGreaterThan(
		0,
	);
	expect(
		Array.isArray(qtyStats.numericColumnStats.distribution),
	).toBe(true);
	expect(qtyStats.numericColumnStats.distribution.length).toBeGreaterThan(0);

	const statusStats = statsPayload.datasetStats.columns.status;
	expect(statusStats.type).toBe("stringColumnStats");
	expect(
		statusStats.stringColumnStats.frequentItems.map(
			(item: { value: string }) => item.value,
		),
	).toContain("delivered");

	const enumRes = await call(
		`/column-stats/v2/refs/${refId}/nodes/${nodeId}/columns/status/enumerate`,
		"POST",
		{},
	);
	expect(enumRes.status).toBe(200);
	const enumJob = await enumRes.json();
	const enumTable = await (
		await call(
			`/streaming-results/owning-rid/${refId}/jobs/${enumJob.jobSucceeded.jobId}/stream`,
		)
	).json();
	expect(enumTable["@type"]).toBe("tablev2");
	expect(enumTable.columns).toEqual(["status", "AGGREGATE_COLUM_0"]);
	expect(enumTable.results[0]).toContain("delivered");

	const analysis = await (
		await call("/analyses/create-analysis/v3?name=StatsAnalysis", "POST")
	).json();
	const suggestedRes = await call(
		`/column-stats/${analysis.rid}/get-filtered-column-suggested-values`,
		"POST",
		{
			column: "status",
			columnsToFilter: {},
			datasourceIdentifier: {
				type: "dataset",
				dataset: { rid: ORDERS, branch: "master" },
			},
		},
	);
	expect(suggestedRes.status).toBe(200);
	const suggestedJob = await suggestedRes.json();
	expect(suggestedJob.jobInfo.type).toBe("succeeded");
	const suggestedTable = await (
		await call(
			`/streaming-results/owning-rid/${analysis.rid}/jobs/${suggestedJob.jobInfo.succeeded.jobId}/stream`,
		)
	).json();
	expect(suggestedTable["@type"]).toBe("tablev2");
	expect(suggestedTable.columns).toEqual(["status"]);
	expect(suggestedTable.results[0]).toContain("delivered");

	const filteredSuggestedRes = await call(
		`/column-stats/${analysis.rid}/get-filtered-column-suggested-values`,
		"POST",
		{
			column: "status",
			columnsToFilter: { status: ["delivered"] },
			datasourceIdentifier: {
				type: "dataset",
				dataset: { rid: ORDERS, branch: "master" },
			},
		},
	);
	const filteredSuggestedJob = await filteredSuggestedRes.json();
	const filteredSuggestedTable = await (
		await call(
			`/streaming-results/owning-rid/${analysis.rid}/jobs/${filteredSuggestedJob.jobInfo.succeeded.jobId}/stream`,
		)
	).json();
	expect(filteredSuggestedTable.results[0]).toEqual(["delivered"]);
});

test("all 17 transform and join boards evaluate against actual dataset rows", async () => {
	const CUSTOMERS = "ri.foundry.main.dataset.customers";

	const sortPath = await build([
		{
			boardType: "custom",
			boardState: {
				"@type": "custom",
				customBoardId: "sort-columns",
				childSetDescription: {
					type: "limit",
					limit: 3,
					parent: {
						type: "sorted",
						parent: { type: "parentPlaceholder" },
						sortedColumns: [
							{
								column: column("unit_price", "DOUBLE"),
								direction: "DESCENDING",
							},
						],
					},
				},
				columnsUsedByBoard: [column("unit_price", "DOUBLE")],
				externalSetsByName: {},
				internalState: {
					applyLimit: true,
					limit: 3,
					columnsToSort: [
						{
							column: column("unit_price", "DOUBLE"),
							direction: "DESCENDING",
						},
					],
					version: "1.0.0",
				},
			},
			boardViewState: null,
		},
	]);
	const sortRes = await sortPath.submit(sortPath.nodes[0]);
	expect(sortRes.main.resultSize).toBe(3);
	const sortedPrices =
		sortRes.main.results[sortRes.main.columns.indexOf("unit_price")];
	expect(sortedPrices[0]).toBeGreaterThanOrEqual(sortedPrices[1] as number);
	expect(sortedPrices[1]).toBeGreaterThanOrEqual(sortedPrices[2] as number);

	const rankPath = await build([
		{
			boardType: "custom",
			boardState: {
				"@type": "custom",
				customBoardId: "rank-filter",
				childSetDescription: {
					type: "aggregateFilter",
					baseSet: { type: "parentPlaceholder" },
					keyColumn: { alias: "", columnInfo: column("status") },
					aggregate: { alias: "", type: "COUNT" },
					limit: 1,
					topOrBottom: "TOP",
					keepOrRemove: "KEEP",
				},
				columnsUsedByBoard: [column("status")],
				externalSetsByName: {},
				internalState: {
					keyColumn: column("status"),
					aggregationType: "COUNT",
					limit: 1,
					topOrBottom: "top",
					keepOrRemove: "keep",
					version: "2.0.0",
				},
			},
			boardViewState: null,
		},
	]);
	const rankRes = await rankPath.submit(rankPath.nodes[0]);
	const rankStatuses = new Set(
		rankRes.main.results[rankRes.main.columns.indexOf("status")],
	);
	expect(rankStatuses.size).toBe(1);
	expect(rankStatuses.has("delivered")).toBe(true);

	const exprAddPath = await build([
		{
			boardType: "expression",
			boardState: {
				"@type": "ExpressionBoardStateV4",
				action: "ADD_NEW_COLUMN",
				expressions: [
					{
						columnName: "line_total",
						expression: "$quantity * $unit_price",
					},
				],
				groupByExpressions: [],
			},
			boardViewState: null,
		},
		{
			boardType: "expression",
			boardState: {
				"@type": "ExpressionBoardStateV4",
				action: "FILTER",
				expressions: [
					{
						columnName: "",
						expression: "$quantity >= 3",
					},
				],
				groupByExpressions: [],
			},
			boardViewState: null,
		},
		{
			boardType: "expression",
			boardState: {
				"@type": "ExpressionBoardStateV4",
				action: "REPLACE_COLUMN",
				expressions: [
					{
						columnName: "quantity",
						expression: "$quantity * 10",
					},
				],
				groupByExpressions: [],
			},
			boardViewState: null,
		},
	]);
	const exprRes = await exprAddPath.submit(exprAddPath.nodes[2]);
	expect(exprRes.main.columns).toContain("line_total");
	const minQtyAfterReplace = Math.min(
		...(exprRes.main.results[
			exprRes.main.columns.indexOf("quantity")
		] as number[]),
	);
	expect(minQtyAfterReplace).toBeGreaterThanOrEqual(30);

	const groupByPath = await build([
		{
			boardType: "custom",
			boardState: {
				"@type": "custom",
				customBoardId: "group-by",
				childSetDescription: {
					type: "aggregate",
					baseSet: { type: "parentPlaceholder" },
					groupBy: [{ alias: "status", columnInfo: column("status") }],
					aggregates: [
						{
							alias: "total_qty",
							column: column("quantity", "INTEGER"),
							type: "SUM",
						},
						{
							alias: "row_count",
							type: "COUNT",
						},
					],
				},
				columnsUsedByBoard: [column("status"), column("quantity", "INTEGER")],
				externalSetsByName: {},
				internalState: {
					groupByColumns: [column("status")],
					columnAggregates: [
						{
							aggregateType: "SUM",
							alias: "total_qty",
							column: column("quantity", "INTEGER"),
						},
					],
					rowCountAggregate: { alias: "row_count" },
					version: "1.0.0",
				},
			},
			boardViewState: null,
		},
	]);
	const groupByRes = await groupByPath.submit(groupByPath.nodes[0]);
	expect(groupByRes.main.columns).toEqual(["status", "total_qty", "row_count"]);
	expect(groupByRes.main.resultSize).toBeGreaterThan(1);

	const joinColsPath = await build([
		{
			boardType: "custom",
			boardState: {
				"@type": "custom",
				customBoardId: "join-columns",
				childSetDescription: {
					type: "join",
					left: { type: "parentPlaceholder" },
					right: { type: "external", name: "incomingSetDescription" },
					joinType: "LEFT_JOIN",
					condition: {
						type: "and",
						conditions: [
							{
								type: "equal",
								left: column("customer_id", "INTEGER"),
								right: column("customer_id", "INTEGER"),
							},
						],
					},
					leftColumns: [
						column("order_id", "INTEGER"),
						column("customer_id", "INTEGER"),
					],
					rightColumns: [column("name", "STRING")],
					sourcePrefix: "",
					targetPrefix: "cust",
				},
				columnsUsedByBoard: [column("customer_id", "INTEGER")],
				externalSetsByName: {
					incomingSetDescription: {
						type: "initial",
						identifier: `${CUSTOMERS}:master`,
					},
				},
				internalState: {
					excludedSourceColumns: [
						column("product_id", "INTEGER"),
						column("quantity", "INTEGER"),
						column("unit_price", "DOUBLE"),
						column("status", "STRING"),
						column("ordered_at", "TIMESTAMP"),
					],
					incomingSetDescription: {
						type: "initial",
						identifier: `${CUSTOMERS}:master`,
					},
					joinPrefix: "cust",
					joinType: "LEFT_JOIN",
					joinedColumns: [column("name", "STRING")],
					matchConditions: [
						{
							sourceColumn: column("customer_id", "INTEGER"),
							joinedColumn: column("customer_id", "INTEGER"),
						},
					],
					matchType: "AND",
					version: "1.0.0",
				},
			},
			boardViewState: null,
		},
	]);
	const joinColsRes = await joinColsPath.submit(joinColsPath.nodes[0]);
	expect(joinColsRes.main.columns).toEqual([
		"order_id",
		"customer_id",
		"cust_name",
	]);
	expect(joinColsRes.main.resultSize).toBe(24);
	expect(joinColsRes.main.results[2][0]).toBeTruthy();

	const curatedJoinPath = await build([
		{
			boardType: "curated-join",
			boardState: {
				"@type": "EnrichmentBoardStateV4",
				joinType: "INNER",
				matchType: {
					type: "ALL",
					terms: [
						{
							operator: "EQUAL",
							sourceColumn: column("customer_id", "INTEGER"),
							targetColumn: column("customer_id", "INTEGER"),
						},
					],
				},
				selectDistinct: false,
				sourcePrefix: "",
				target: { rid: CUSTOMERS, branch: "master" },
				targetColumns: [column("name", "STRING")],
				targetPrefix: "enriched",
			},
			boardViewState: null,
		},
	]);
	const curatedRes = await curatedJoinPath.submit(curatedJoinPath.nodes[0]);
	expect(curatedRes.main.columns).toContain("enriched_name");
	expect(curatedRes.main.resultSize).toBe(24);

	const joinRowsPath = await build([
		{
			boardType: "custom",
			boardState: {
				"@type": "custom",
				customBoardId: "join-rows",
				childSetDescription: {
					type: "setMath",
					left: { type: "parentPlaceholder" },
					right: { type: "external", name: "incomingSetDescription" },
					mode: "BY_COLUMN_NAME",
					operation: "UNION",
				},
				columnsUsedByBoard: [],
				externalSetsByName: {
					incomingSetDescription: {
						type: "initial",
						identifier: `${ORDERS}:master`,
					},
				},
				internalState: {
					allowSchemaCoercion: false,
					incomingSetDescription: {
						type: "initial",
						identifier: `${ORDERS}:master`,
					},
					operation: "UNION",
					version: "1.0.0",
				},
			},
			boardViewState: null,
		},
	]);
	const joinRowsRes = await joinRowsPath.submit(joinRowsPath.nodes[0]);
	expect(joinRowsRes.main.resultSize).toBe(48);

	const setMathPath = await build([
		{
			boardType: "set-math",
			boardState: {
				"@type": "SetMathBoardStateV1",
				matchOption: "ALL",
				matchType: { terms: [], type: "ALL" },
				operation: "SUBTRACT",
				target: { rid: ORDERS, branch: "master" },
			},
			boardViewState: null,
		},
	]);
	const setMathRes = await setMathPath.submit(setMathPath.nodes[0]);
	expect(setMathRes.main.resultSize).toBe(0);

	const unpivotPath = await build([
		{
			boardType: "custom",
			boardState: {
				"@type": "custom",
				customBoardId: "unpivot",
				childSetDescription: { type: "parentPlaceholder" },
				columnsUsedByBoard: [
					column("order_id", "INTEGER"),
					column("quantity", "INTEGER"),
					column("status", "STRING"),
				],
				externalSetsByName: {},
				internalState: {
					columnsToKeep: [column("order_id", "INTEGER")],
					columnsToUnpivot: [
						column("quantity", "INTEGER"),
						column("status", "STRING"),
					],
					columnForConvertedColumnNames: "metric_name",
					columnForConvertedValues: "metric_value",
					version: "1.0.0",
				},
			},
			boardViewState: null,
		},
	]);
	const unpivotRes = await unpivotPath.submit(unpivotPath.nodes[0]);
	expect(unpivotRes.main.columns).toEqual([
		"order_id",
		"metric_name",
		"metric_value",
	]);
	expect(unpivotRes.main.resultSize).toBe(48);

	const stringTransformPath = await build([
		{
			boardType: "convert-types",
			boardState: {
				conversions: [
					{
						column: column("quantity", "INTEGER"),
						type: "STRING",
					},
				],
				version: "1.0.0",
			},
			boardViewState: null,
		},
		{
			boardType: "find-and-replace",
			boardState: {
				"@type": "FindAndReplaceBoardStateV1",
				columns: [column("status", "STRING")],
				findType: "exactStringCaseSensitive",
				regexToFind: "delivered",
				replacement: "completed",
			},
			boardViewState: null,
		},
		{
			boardType: "parse-date",
			boardState: {
				"@type": "ParseDateBoardStateV1",
				columns: [column("ordered_at", "STRING")],
				format: "yyyy-MM-dd",
			},
			boardViewState: null,
		},
		{
			boardType: "split-column",
			boardState: {
				"@type": "SplitColumnBoardStateV1",
				column: column("ordered_at", "STRING"),
				delimiter: "-",
				isRegex: false,
				newColumns: [
					{ index: 0, name: "order_year" },
					{ index: 1, name: "order_month" },
				],
				parts: 2,
				removeOriginalColumn: false,
			},
			boardViewState: null,
		},
		{
			boardType: "combine-columns",
			boardState: {
				"@type": "CombineColumnsBoardStateV1",
				delimiter: ":",
				inputColumns: [
					column("status", "STRING"),
					column("order_year", "STRING"),
				],
				newColumnName: "status_year",
				removeCombinedColumns: false,
			},
			boardViewState: null,
		},
		{
			boardType: "duplicate-columns",
			boardState: {
				"@type": "DuplicateColumnsBoardStateV1",
				columnsToDuplicate: [
					{
						column: column("status", "STRING"),
						newColumnName: "status_copy",
					},
				],
			},
			boardViewState: null,
		},
		{
			boardType: "column-editor",
			boardState: {
				"@type": "ColumnEditorBoardStateV1",
				newColumns: [
					{
						method: "BINARY_ARITHMETIC_OPERATION_RIGHT_CONSTANT",
						columnInfo: {
							"@class":
								"latitude.api.column.binarynumericconstant.BinaryNumericConstantColumnInfoV1",
							name: "price_plus_ten",
							left: column("unit_price", "DOUBLE"),
							operation: "SUM",
							right: 10,
						},
					},
				],
			},
			boardViewState: null,
		},
		{
			boardType: "reorder-columns",
			boardState: {
				reorderedColumns: [
					column("order_id", "INTEGER"),
					column("status", "STRING"),
					column("status_copy", "STRING"),
					column("status_year", "STRING"),
					column("price_plus_ten", "DOUBLE"),
				],
				version: "1.0.0",
			},
			boardViewState: null,
		},
	]);
	const transformedRes = await stringTransformPath.submit(
		stringTransformPath.nodes[7],
	);
	expect(transformedRes.main.columns).toEqual([
		"order_id",
		"status",
		"status_copy",
		"status_year",
		"price_plus_ten",
	]);
	expect(transformedRes.main.results[1][0]).toBe("completed");
	expect(transformedRes.main.results[2][0]).toBe("completed");
	expect(String(transformedRes.main.results[3][0])).toStartWith("completed:20");
	expect(Number(transformedRes.main.results[4][0])).toBeCloseTo(
		orderRows[0].unit_price + 10,
		2,
	);
});



test("a new column editor board starts with every parent column and can drop columns", async () => {
	const { rid, nodes, submit } = await build([
		{
			boardType: "column-editor",
			boardViewState: {
				"@type": "ColumnEditorBoardViewStateV1",
				showExisting: false,
			},
			parameters: { parameters: {} },
		},
	]);
	const [snapshotRes] = (
		await (await call(`/refs/${rid}/nodes/${nodes[0]}/board`)).json()
	).snapshots.slice(-1);
	expect(snapshotRes.boardState["@type"]).toBe("ColumnEditorBoardStateV4");
	expect(snapshotRes.boardState.newColumns).toEqual([]);
	expect(snapshotRes.boardState.selectDistinct).toBe(false);
	const names = snapshotRes.boardState.existingColumns.map(
		(c: { name: string }) => c.name,
	);
	expect(names).toEqual([
		"order_id",
		"customer_id",
		"product_id",
		"quantity",
		"unit_price",
		"ordered_at",
		"status",
	]);
	expect((await submit(nodes[0])).main.columns).toEqual(names);
	const updated = await (
		await call(`/refs/${rid}/nodes/${nodes[0]}/state`, "PUT", {
			state: {
				...snapshotRes.boardState,
				existingColumns: [column("status"), column("quantity", "INTEGER")],
				newColumns: [
					{
						method: "BINARY_ARITHMETIC_OPERATION_RIGHT_CONSTANT",
						columnInfo: {
							"@class":
								"latitude.api.column.binarynumericconstant.BinaryNumericConstantColumnInfoV1",
							name: "price_plus_ten",
							left: column("unit_price", "DOUBLE"),
							operation: "SUM",
							right: 10,
						},
					},
				],
				selectDistinct: true,
			},
		})
	).json();
	const result = await submit(updated.metadata.toNodeId.id);
	expect(result.main.columns).toEqual([
		"quantity",
		"status",
		"price_plus_ten",
	]);
	const distinct = new Set(
		orderRows.map(
			(row) => `${row.quantity}|${row.status}|${Number(row.unit_price) + 10}`,
		),
	);
	expect(result.main.results[0].length).toBe(distinct.size);
});

test("viewer boards answer with the aggregated result keys their charts read", async () => {
	const tally = (key: (row: Record<string, any>) => string) => {
		const counts = new Map<string, number>();
		for (const row of orderRows)
			counts.set(key(row), (counts.get(key(row)) ?? 0) + 1);
		return counts;
	};
	const byStatus = tally((row) => String(row.status));
	const { nodes, submit } = await build([
		{
			boardType: "histogram",
			boardState: {
				"@type": "HistogramBoardStateV2",
				aggregateType: "COUNT",
				displayType: null,
				groupBy: {
					"@class": "latitude.api.column.aliased.AliasedColumnV1",
					column: column("status"),
					identifier: "status",
				},
			},
		},
	]);
	const histogram = await submit(nodes[0]);
	expect(histogram.main.columns).toEqual([
		"latitude_alias_groupby",
		"latitude_alias_aggregate",
	]);
	const [labels, counts] = histogram.main.results;
	expect(
		Object.fromEntries(labels.map((label, i) => [label, counts[i]])),
	).toEqual(Object.fromEntries(byStatus));
	expect(histogram.total.results[0][0]).toBe(orderRows.length);

	const timeseries = await build([
		{
			boardType: "timeseries",
			boardState: {
				"@type": "TimeseriesBoardStateV2",
				includeOverall: false,
				timeBucket: "MONTH",
				timeColumn: column("ordered_at", "TIMESTAMP"),
				valueColumnAggregate: "COUNT",
				seriesColumn: column("status"),
			},
		},
		{
			boardType: "timeseries",
			boardState: {
				"@type": "TimeseriesBoardStateV2",
				includeOverall: false,
				timeBucket: "MONTH",
				timeColumn: column("ordered_at", "TIMESTAMP"),
				valueColumn: column("quantity", "INTEGER"),
				valueColumnAggregate: "SUM",
			},
		},
	]);
	const multi = await timeseries.submit(timeseries.nodes[0]);
	expect(Object.keys(multi)).toEqual(["multi"]);
	expect(multi.multi.columns).toEqual([
		"latitude_alias_x",
		"latitude_alias_series",
		"latitude_alias_y",
	]);
	const multiTotal = multi.multi.results[2].reduce(
		(sum: number, value: number) => sum + value,
		0,
	);
	expect(multiTotal).toBe(orderRows.length);
	const single = await timeseries.submit(timeseries.nodes[1]);
	expect(Object.keys(single)).toEqual(["single"]);
	expect(single.single.columns).toEqual(["latitude_alias_x", "latitude_alias_y"]);
	for (const start of single.single.results[0])
		expect(new Date(start).getUTCDate()).toBe(1);
	expect(
		single.single.results[1].reduce((sum: number, v: number) => sum + v, 0),
	).toBe(orderRows.reduce((sum, row) => sum + Number(row.quantity), 0));

	const grid = await build([
		{
			boardType: "grid",
			boardState: {
				"@type": "GridBoardStateV1",
				valueColumnAggregate: "COUNT",
				xColumn: column("status"),
				yColumn: column("product_id", "INTEGER"),
			},
		},
		{
			boardType: "distribution",
			boardState: {
				"@type": "DistributionBoardStateV1",
				aggregateType: "COUNT",
				bucketColumn: column("quantity", "INTEGER"),
				numBuckets: 10,
			},
		},
	]);
	const cells = await grid.submit(grid.nodes[0]);
	expect(cells.main.columns).toEqual([
		"latitude_alias_xcolumn",
		"latitude_alias_ycolumn",
		"latitude_alias_value",
	]);
	expect(cells.main.resultSize).toBe(
		tally((row) => `${row.status}|${row.product_id}`).size,
	);
	const histo = await grid.submit(grid.nodes[1]);
	expect(histo.main.columns).toEqual(["x", "y"]);
	const [buckets, sizes] = histo.main.results;
	expect(sizes.reduce((sum: number, v: number) => sum + v, 0)).toBe(
		orderRows.length,
	);
	const quantities = orderRows.map((row) => Number(row.quantity));
	expect(buckets[0].lowerBound).toBe(Math.min(...quantities));
	expect(buckets.at(-1).upperBound).toBeCloseTo(Math.max(...quantities));
	for (const bucket of buckets) {
		const inside = quantities.filter(
			(q) =>
				q >= bucket.lowerBound &&
				(q < bucket.upperBound ||
					(bucket === buckets.at(-1) && q <= bucket.upperBound)),
		).length;
		expect(sizes[buckets.indexOf(bucket)]).toBe(inside);
	}
});

test("heatmap boards answer with geohash buckets as base-32 integers", async () => {
	const alphabet = "0123456789bcdefghjkmnpqrstuvwxyz";
	const encode = (lat: number, lon: number, precision: number) => {
		let hash = "";
		let bits = 0;
		let value = 0;
		let even = true;
		const latRange = [-90, 90];
		const lonRange = [-180, 180];
		while (hash.length < precision) {
			const range = even ? lonRange : latRange;
			const point = even ? lon : lat;
			const mid = (range[0] + range[1]) / 2;
			value = value * 2 + (point >= mid ? 1 : 0);
			if (point >= mid) range[0] = mid;
			else range[1] = mid;
			even = !even;
			bits += 1;
			if (bits === 5) {
				hash += alphabet[value];
				bits = 0;
				value = 0;
			}
		}
		return hash;
	};
	const toInt = (hash: string) =>
		hash.split("").reduce((total, char) => total * 32 + alphabet.indexOf(char), 0);
	const [header, ...lines] = (filesOf("ri.foundry.main.dataset.stores")[0]?.content ?? "")
		.trim()
		.split("\n");
	expect(header).toBe("store_id,city,latitude,longitude,revenue");
	const stores = lines.map((line) => line.split(","));
	const expected = new Map<number, number>();
	for (const row of stores) {
		const key = toInt(encode(Number(row[2]), Number(row[3]), 5));
		expected.set(key, (expected.get(key) ?? 0) + Number(row[4]));
	}
	const board = (state: Record<string, unknown>) => ({
		boardType: "heatmap",
		boardState: { "@type": "HeatmapBoardStateV1", ...state },
	});
	const map = await build(
		[
			board({
				latitudeColumn: column("latitude", "DOUBLE"),
				longitudeColumn: column("longitude", "DOUBLE"),
				valueColumn: column("revenue", "DOUBLE"),
				valueColumnAggregate: "SUM",
			}),
			board({
				latitudeColumn: column("latitude", "DOUBLE"),
				longitudeColumn: column("longitude", "DOUBLE"),
				valueColumnAggregate: "COUNT",
			}),
		],
		"ri.foundry.main.dataset.stores",
	);
	const sums = await map.submit(map.nodes[0]);
	expect(sums.main.columns).toEqual(["latitude_alias_geohash", "latitude_alias_value"]);
	const [hashes, values] = sums.main.results as [number[], number[]];
	expect(new Map(hashes.map((hash, index) => [hash, values[index]]))).toEqual(expected);
	const counts = await map.submit(map.nodes[1]);
	const [countHashes, countValues] = counts.main.results as [number[], number[]];
	expect(countValues.reduce((sum, value) => sum + value, 0)).toBe(stores.length);
	expect(countValues[countHashes.indexOf(toInt(encode(48.8566, 2.3522, 5)))]).toBe(2);
});
