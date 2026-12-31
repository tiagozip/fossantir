import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coreNamespace } from "../lib/fusion-functions";
import { rowsOfLookup } from "../lib/fusion-sources";
import { connections, datasetSources, me, now, resources, schemas } from "../lib/store";
import fusion, { fusionSocket } from "../services/fusion";
import fusionFileConversion, { fusionFileConversionSocket } from "../services/fusion-file-conversion";

const request = async (path: string, method = "GET", data: unknown = {}) => {
	const url = new URL(`http://localhost/fusion/api${path}`);
	const response = await fusion.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url),
		body: async () => data,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return {
		status: response.status,
		body: response.status === 204 ? null : await response.json(),
	};
};

const R1 = ":!!!9~0459";
const R2 = ":!!#9~0459";

const literal = (value: string) => ({
	value,
	rawValue: value,
	type: "literal",
});

const sheetOperations = [
	{
		rowAfter: null,
		newRows: [R1, R2],
		sheetId: "sheet1",
		rowBefore: null,
		type: "addRow_V2",
	},
	{
		columnBefore: null,
		sheetId: "sheet1",
		newColumns: [R1],
		type: "addColumn_V3",
		columnAfter: null,
	},
	{
		sheetId: "sheet1",
		cells: { [R1]: { [R1]: literal("5") } },
		type: "setCell_V3",
	},
	{
		sheetId: "sheet1",
		cells: {
			[R2]: {
				[R1]: {
					type: "expression",
					expression: {
						type: "BINARY_EXPRESSION",
						operation: "ADD",
						left: { type: "DECIMAL_LITERAL", value: "1" },
						right: { type: "DECIMAL_LITERAL", value: "2" },
					},
				},
			},
		},
		type: "setCell_V3",
	},
];

test("fusion lists datasets as sources and searches their rows", async () => {
	const sources = await request("/search-sources/sources", "POST", {
		existingSources: [],
	});
	expect(sources.status).toBe(200);
	const flights = sources.body.sources.find(
		(source: { displayName: string }) => source.displayName === "flights",
	);
	expect(flights.lookupName).toBe("flights");
	expect(flights.identifier.foundry.datasetRid).toBe(
		"ri.foundry.main.dataset.flights",
	);
	expect(flights.attributes).toContain("origin");
	const search = await request("/search/context-search", "POST", {
		sources: [],
		unresolvedSources: [
			{
				type: "unresolvedFoundry",
				unresolvedFoundry: {
					datasetRid: "ri.foundry.main.dataset.flights",
					branchId: "master",
				},
			},
		],
		keywords: { "__tag;0": { literal: "JFK" } },
		columnConstraints: {},
		grid: {},
		hasSourcesTag: true,
	});
	const [match] =
		search.body.results["__tag;0"][0].entityMatches[0].matchingEntityIds;
	expect(search.body.entities[match].attributes.origin).toBe("JFK");
});

test("fusion stores edits, evaluates formulas and bumps result versions", async () => {
	const { body: rid } = await request("/documents/create/v3", "POST", {
		name: "Test sheet",
	});
	expect(typeof rid).toBe("string");
	const applied = await request(
		`/ot/artifact/_apply/${rid}?baseRevisionId=0&clientId=test`,
		"POST",
		sheetOperations,
	);
	expect(applied.status).toBe(200);
	const loaded = await request(`/ot/artifact/_get/${rid}`);
	expect(loaded.body.object.type).toBe("document_state_V6");
	expect(
		Object.keys(loaded.body.object.sheets.sheet1.resultVersions).length,
	).toBeGreaterThan(0);
	const poll = await request("/longpoll/v0/_poll", "POST", [
		{ artifactId: rid, id: "subscription", revisionId: 0 },
	]);
	expect(poll.body[0].operations.length).toBe(applied.body.operations.length);
});

test("fusion restores a saved snapshot", async () => {
	const { body: rid } = await request("/documents/create/v3", "POST", {});
	await request(
		`/ot/artifact/_apply/${rid}?baseRevisionId=0&clientId=test`,
		"POST",
		sheetOperations,
	);
	const before = await request(`/ot/artifact/_get/${rid}`);
	await request(`/ot/artifact/_create_commit_checked/${rid}`, "POST", {
		description: "Saved",
	});
	await request(
		`/ot/artifact/_apply/${rid}?baseRevisionId=${before.body.revisionId}&clientId=test`,
		"POST",
		[
			{
				sheetId: "sheet1",
				cells: { [R1]: { [R1]: literal("99") } },
				type: "setCell_V3",
			},
		],
	);
	const restored = await request(`/ot/artifact/_restore/${rid}`, "POST", {
		clientId: "test",
		revision: before.body.revisionId,
	});
	expect(restored.status).toBe(200);
	const after = await request(`/ot/artifact/_get/${rid}`);
	expect(
		JSON.stringify(after.body.object.sheets.sheet1.stringMap),
	).not.toContain("99");
	expect(JSON.stringify(after.body.object.sheets.sheet1.stringMap)).toContain(
		"5",
	);
	expect(after.body.revisionId).toBeGreaterThan(before.body.revisionId);
});

test("fusion rejects stale and unsupported edits without partial writes", async () => {
	const { body: rid } = await request("/documents/create/v3", "POST", {});
	expect(
		(await request(`/ot/artifact/_apply/${rid}?baseRevisionId=9`, "POST", []))
			.status,
	).toBe(409);
	const result = await request(
		`/ot/artifact/_apply/${rid}?baseRevisionId=0`,
		"POST",
		[
			{ type: "addRow_V2", sheetId: "sheet1", newRows: ["row1"] },
			{ type: "unsupported", sheetId: "sheet1" },
		],
	);
	expect(result.status).toBe(400);
	const loaded = await request(`/ot/artifact/_get/${rid}`);
	expect(loaded.body.revisionId).toBe(0);
	expect(loaded.body.object.sheets.sheet1.rows).toEqual({});
});

test("fusion creates separate sheets and saves independent history snapshots", async () => {
	const { body: rid } = await request("/documents/create/v3", "POST", {});
	await request(`/ot/artifact/_create_commit_checked/${rid}`, "POST", {
		description: "Before",
	});
	await request(`/ot/artifact/_apply/${rid}?baseRevisionId=0`, "POST", [
		{ type: "addSheet_V2", sheetId: "second" },
	]);
	const loaded = await request(`/ot/artifact/_get/${rid}`);
	expect(loaded.body.object.sheets.second.name).toBe("Sheet2");
	const snapshot = await request(`/ot/artifact/_commit/${rid}?revision=0`);
	expect(snapshot.body.object.sheets.second).toBeUndefined();
	expect(snapshot.body.metadata.description).toBe("Before");
	expect(
		(await request(`/ot/artifact/_delete_commit/${rid}?revision=0`, "DELETE"))
			.status,
	).toBe(204);
	expect(
		(await request(`/ot/artifact/_commit_metadata/${rid}`)).body
			.commitMetadataByRevisionId,
	).toEqual({});
});

const formula = (identifier: string, args: unknown[]) => ({
	type: "expression",
	expression: {
		type: "FUNCTION_EXPRESSION_V2",
		namespace: coreNamespace,
		identifier,
		arguments: args,
	},
});

const str = (value: string) => ({ type: "STRING_LITERAL", value });
const num = (value: number) => ({
	type: "DECIMAL_LITERAL",
	value: String(value),
});

const evaluateColumn = async (cells: unknown[]) => {
	const { body: rid } = await request("/documents/create/v3", "POST", {});
	const id = (index: number) => `:!!!9~${1000 + index}`;
	const rows = cells.map((_, index) => id(index));
	const col = id(0);
	await request(
		`/ot/artifact/_apply/${rid}?baseRevisionId=0&clientId=test`,
		"POST",
		[
			{
				type: "addRow_V2",
				sheetId: "sheet1",
				newRows: rows,
				rowBefore: null,
				rowAfter: null,
			},
			{
				type: "addColumn_V3",
				sheetId: "sheet1",
				newColumns: [col],
				columnBefore: null,
				columnAfter: null,
			},
			...cells.map((cell, index) => ({
				type: "setCell_V3",
				sheetId: "sheet1",
				cells: { [rows[index]]: { [col]: cell } },
			})),
		],
	);
	const sent: string[] = [];
	const socket = {
		data: { fusionRid: rid },
		send: (message: string) => sent.push(message),
	};
	await fusionSocket.message(
		socket as never,
		JSON.stringify({
			type: "getResult",
			getResult: {
				rows,
				cols: [col],
				viewportVersions: [
					{
						versions: {
							sheet1: Object.fromEntries(
								rows.map((_, index) => [index, { 0: 1 }]),
							),
						},
					},
				],
				otherVersions: [],
			},
		}),
	);
	const reply = JSON.parse(sent[0]).setResult.results[0].results.sheet1;
	return rows.map((_, index) => reply[index][0].result);
};

test("fusion evaluates array lookups over dataset rows", async () => {
	const origins = ((await rowsOfLookup("flights")) ?? []).map(
		(row) => row.origin,
	);
	const all = formula("lookup-array", [str("flights"), str("origin")]);
	const [array, distinct, sorted, second, missing] = await evaluateColumn([
		all,
		formula("lookup-distinct", [str("flights"), str("origin")]),
		formula("lookup-sorted", [
			str("flights"),
			str("origin"),
			str("origin"),
			str("DESC"),
		]),
		formula("array-get-at", [all.expression, num(2)]),
		formula("lookup-array", [
			str("flights"),
			str("origin"),
			str("origin"),
			str("NOPE"),
		]),
	]);
	const values = (result: { result: { result: unknown }[] }) =>
		result.result.map((element) => element.result);
	expect(array.type).toBe("success_array");
	expect(array.resultType.type).toBe("ARRAY_TYPE");
	expect(values(array)).toEqual(origins);
	expect(values(distinct)).toEqual(
		[...new Set(origins)].filter(Boolean).sort(),
	);
	expect(sorted.result[0].result).toBe([...origins].sort().at(-1));
	expect(second.result).toBe(origins[1]);
	expect(missing.result).toEqual([]);
});

test("fusion evaluates lookups against virtual datasets via the query engine", async () => {
	const dir = mkdtempSync(join(tmpdir(), "fusion-virtual-"));
	const dbPath = join(dir, "virtual.sqlite");
	const db = new Database(dbPath);
	db.run(
		"create table warehouse_orders (order_id integer, region text, total integer)",
	);
	db.run(
		"insert into warehouse_orders values (101, 'West', 250), (102, 'East', 400), (103, 'West', 150)",
	);
	db.close();

	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const connectionRid = `ri.magritte..source.${crypto.randomUUID()}`;
	const lookupName = "virtual_warehouse_orders";
	const stamp = now();
	resources.push({
		rid: datasetRid,
		name: lookupName,
		type: "dataset",
		parent: "ri.compass.main.folder.proj-demo",
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	schemas.push({
		datasetRid,
		branchId: "master",
		fields: [
			{ name: "order_id", type: "INTEGER", nullable: false },
			{ name: "region", type: "STRING", nullable: false },
			{ name: "total", type: "INTEGER", nullable: false },
		],
	});
	connections.push({
		rid: connectionRid,
		name: "fusion virtual sqlite",
		type: "sqlite",
		config: { path: dbPath },
		secretRef: null,
	});
	datasetSources.push({
		datasetRid,
		connectionRid,
		tableRef: "warehouse_orders",
		query: null,
	});

	const [single, westTotals, distinctRegions, sortedTotals] =
		await evaluateColumn([
			formula("lookup", [
				str(lookupName),
				str("total"),
				str("order_id"),
				num(102),
			]),
			formula("lookup-array", [
				str(lookupName),
				str("total"),
				str("region"),
				str("West"),
			]),
			formula("lookup-distinct", [str(lookupName), str("region")]),
			formula("lookup-sorted", [
				str(lookupName),
				str("order_id"),
				str("total"),
				str("DESC"),
			]),
		]);
	const values = (result: { result: { result: unknown }[] }) =>
		result.result.map((element) => element.result);
	expect(single.type).toBe("success_decimal");
	expect(single.result).toBe("400");
	expect(values(westTotals)).toEqual(["250", "150"]);
	expect(values(distinctRegions)).toEqual(["East", "West"]);
	expect(values(sortedTotals)).toEqual(["102", "101", "103"]);
});

const workbook = () => {
	const script = `import io, sys, openpyxl
wb = openpyxl.Workbook()
ws = wb.active
ws.title = "Stock"
ws.append(["item", "qty"])
ws.append(["apples", 3])
ws.append(["pears", None])
prices = wb.create_sheet("Prices")
prices.append(["item", "price"])
prices.append(["apples", 1.5])
buffer = io.BytesIO()
wb.save(buffer)
sys.stdout.buffer.write(buffer.getvalue())`;
	return Bun.spawnSync(["uv", "run", "--with", "openpyxl", "python3", "-c", script]).stdout;
};

test("fusion imports every workbook sheet into a new document via fusion-file-conversion", async () => {
	const url = new URL(
		"http://localhost/fusion-file-conversion/api/excel/trigger-import/v2?filename=Stock.xlsx",
	);
	const response = await fusionFileConversion.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST", body: workbook() }),
		body: async () => ({}),
	});
	const uploadId = await response?.json();
	expect(typeof uploadId).toBe("string");

	const sent: string[] = [];
	const socket = {
		data: { uploadId },
		send: (message: string) => sent.push(message),
		close: () => {},
	};

	fusionFileConversionSocket.open(socket as never);
	const messages = sent.map((m) => JSON.parse(m));
	expect(messages[0].type).toBe("totalSheets");
	expect(messages[0].totalSheets.totalSheets).toBe(2);
	expect(messages[2].type).toBe("importCompleted");
	const documentRid = messages[2].importCompleted.documentRid;

	const loaded = await request(`/ot/artifact/_get/${documentRid}`);
	const sheets = Object.values(loaded.body.object.sheets) as {
		name: string;
		rows: Record<string, unknown>;
		columns: Record<string, unknown>;
		stringMap: { entries: [number, string, number][] };
	}[];
	expect(sheets.map((sheet) => sheet.name)).toEqual(["Stock", "Prices"]);
	const [stock] = sheets;
	expect(Object.keys(stock.rows).length).toBe(3);
	expect(Object.keys(stock.columns).length).toBe(2);
	const strings = JSON.stringify(stock.stringMap);
	expect(strings).toContain("apples");
	expect(strings).toContain("pears");
});

test("fusion syncs endpoints list, stop, start, and trigger dataset syncs", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const initial = await request("/syncs");
	expect(initial.status).toBe(200);
	const flightsSync = initial.body.syncs.find(
		(sync: { datasetRid: string }) => sync.datasetRid === datasetRid,
	);
	expect(flightsSync).toMatchObject({
		datasetRid,
		branchId: "master",
		path: "/Home/Demo Project/datasets/flights",
		syncStatus: "IDLE",
		isTrashed: false,
	});
	expect(flightsSync.lastSyncedTransactionId).toBe(
		flightsSync.latestTransactionId,
	);

	const stale = await request("/search-sources/stale-sources", "POST", {
		sources: {
			s1: {
				type: "foundry",
				foundry: {
					datasetRid,
					branchId: "master",
					transactionRid: flightsSync.latestTransactionId,
				},
			},
			s2: {
				type: "foundry",
				foundry: {
					datasetRid,
					branchId: "master",
					transactionRid: "ri.foundry-catalog.main.transaction.old",
				},
			},
		},
	});
	expect(stale.status).toBe(200);
	expect(Object.keys(stale.body.staleSources)).toEqual(["s2"]);
	expect(stale.body.staleSources.s2.foundry).toMatchObject({
		datasetRid,
		branchId: "master",
		transactionRid: flightsSync.latestTransactionId,
	});

	const stopped = await request(
		`/syncs/stop/dataset/${datasetRid}/branch/master`,
		"DELETE",
	);
	expect(stopped.status).toBe(200);

	const afterStop = await request("/syncs");
	expect(
		afterStop.body.syncs.some(
			(sync: { datasetRid: string }) => sync.datasetRid === datasetRid,
		),
	).toBe(false);
	const sourcesAfterStop = await request("/search-sources/sources", "POST", {});
	expect(
		sourcesAfterStop.body.sources.some(
			(source: { identifier: { foundry: { datasetRid: string } } }) =>
				source.identifier.foundry.datasetRid === datasetRid,
		),
	).toBe(false);

	const started = await request("/syncs/start", "POST", {
		datasets: [
			{ datasetRid, branchId: "master" },
			{ datasetRid: "ri.foundry.main.dataset.missing", branchId: "master" },
		],
	});
	expect(started.status).toBe(200);
	expect(started.body.successfulSync).toEqual({
		datasetRid,
		branchId: "master",
	});
	expect(started.body.failedSyncs).toEqual([
		{
			datasetRid: "ri.foundry.main.dataset.missing",
			branchId: "master",
			errorMessage: "Dataset not found: ri.foundry.main.dataset.missing",
		},
	]);

	const triggered = await request(
		`/syncs/trigger-sync/dataset/${datasetRid}/branch/master`,
		"DELETE",
	);
	expect(triggered.status).toBe(200);

	const sourcesAfterStart = await request(
		"/search-sources/sources",
		"POST",
		{},
	);
	expect(
		sourcesAfterStart.body.sources.some(
			(source: { identifier: { foundry: { datasetRid: string } } }) =>
				source.identifier.foundry.datasetRid === datasetRid,
		),
	).toBe(true);
});

test("fusion evaluates lookup-dropdown and serves /search/suggest matching values", async () => {
	const [dropdown] = await evaluateColumn([
		formula("lookup-dropdown", [
			str("flights"),
			str("dest"),
			str("JFK"),
			str("origin"),
			str("SFO"),
		]),
	]);
	expect(dropdown.type).toBe("success_tagged_value_derived");
	expect(dropdown.evalResult).toEqual({
		type: "success_string",
		result: "JFK",
		resultType: { type: "STRING_TYPE" },
	});
	expect(dropdown.tags).toContain("DROPDOWN:SUGGEST_SELECT");
	expect(dropdown.tags).toContain("SUGGEST:RESULT_COLUMN:dest");
	expect(dropdown.tags).toContain("SUGGEST:CURRENT_LABEL:JFK");

	const sourceTag = (dropdown.tags as string[]).find((tag) =>
		tag.startsWith("SUGGEST:SOURCE_ID:"),
	);
	expect(sourceTag).toBeDefined();
	const sourceIdentifier = JSON.parse(
		(sourceTag as string).slice("SUGGEST:SOURCE_ID:".length),
	);

	const suggested = await request("/search/suggest", "POST", {
		sourceIdentifier,
		targetColumn: "dest",
		targetValue: "",
		filterColumns: ["origin"],
		filterValues: ["SFO"],
	});
	expect(suggested.status).toBe(200);
	expect(suggested.body.results).toEqual(["ORD"]);

	const allDest = await request("/search/suggest", "POST", {
		sourceIdentifier,
		targetColumn: "dest",
		targetValue: "la",
		filterColumns: [],
		filterValues: [],
	});
	expect(allDest.status).toBe(200);
	expect(allDest.body.results).toEqual(["LAX"]);
});



test("fusion evaluates every registered core function", async () => {
	const id = (index: number) => `:!!!9~${1000 + index}`;
	const data = [3, 1, 4, 1, 5];
	const values = {
		type: "RANGE_EXPRESSION_V2",
		sheetId: "sheet1",
		cells: [
			{ row: id(0), col: id(0), rowLocked: false, colLocked: false },
			{ row: id(data.length - 1), col: id(0), rowLocked: false, colLocked: false },
		],
	};
	const bool = (value: boolean) => ({ type: "BOOLEAN_LITERAL", value });
	const call = (identifier: string, args: unknown[]) =>
		formula(identifier, args).expression;
	const cases: [string, unknown[], unknown][] = [
		["match", [num(4), values, num(0)], 3],
		["index", [values, num(5)], 5],
		["choose", [num(2), str("a"), str("b")], "b"],
		["sumif", [values, str(">2")], 12],
		["countif", [values, num(1)], 2],
		["countifs", [values, str(">=3")], 3],
		["averageif", [values, str("<5")], 2.25],
		["maxifs", [values, values, str("<5")], 4],
		["minifs", [values, values, str(">1")], 3],
		["sumifs", [values, values, str("<>1")], 12],
		["xlookup", [num(4), values, values, str("none")], 4],
		["xlookup", [num(9), values, values, str("none")], "none"],
		["ifs", [bool(false), num(1), bool(true), num(2)], 2],
		["switch", [num(2), num(1), str("one"), num(2), str("two"), str("other")], "two"],
		["iferror", [call("mod", [num(1), num(0)]), str("fallback")], "fallback"],
		["xor", [bool(true), bool(false)], true],
		["left", [str("fusion"), num(3)], "fus"],
		["right", [str("fusion"), num(2)], "on"],
		["mid", [str("fusion"), num(2), num(3)], "usi"],
		["find", [str("s"), str("fusion")], 3],
		["search", [str("S"), str("fusion")], 3],
		["substitute", [str("a-b-c"), str("-"), str("+")], "a+b+c"],
		["replace", [str("abcdef"), num(2), num(3), str("X")], "aXef"],
		["textjoin", [str(","), bool(true), values], "3,1,4,1,5"],
		["text", [num(0.256), str("0.0%")], "25.6%"],
		["trim", [str("  a   b ")], "a b"],
		["proper", [str("hello world")], "Hello World"],
		["date", [num(2024), num(1), num(31)], 45322],
		["edate", [num(45322), num(1)], 45351],
		["eomonth", [num(45322), num(1)], 45351],
		["networkdays", [str("2024-01-01"), str("2024-01-07")], 5],
		["workday", [str("2024-01-05"), num(1)], 45299],
		["datedif", [str("2020-01-15"), str("2024-01-14"), str("Y")], 3],
		["weeknum", [str("2024-01-07")], 2],
		["yearfrac", [str("2024-01-01"), str("2024-07-01")], 0.5],
		["roundup", [num(1.21), num(1)], 1.3],
		["mod", [num(-3), num(2)], 1],
		["power", [num(2), num(10)], 1024],
		["sumproduct", [values, values], 52],
		["median", [values], 3],
		["stdev", [values], 1.78885438199983],
		["var", [values], 3.2],
		["percentile", [values, num(0.5)], 3],
		["quartile", [values, num(1)], 1],
		["rank", [num(4), values], 2],
		["large", [values, num(2)], 4],
		["small", [values, num(2)], 1],
		["pmt", [num(0.01), num(12), num(1000)], -88.8487886783417],
		["fv", [num(0.01), num(12), num(-100)], 1268.2503013197],
		["pv", [num(0.01), num(12), num(-100)], 1125.50774734846],
		["npv", [num(0.1), num(110), num(121)], 200],
		["rate", [num(12), num(-88.8487886783417), num(1000)], 0.01],
	];
	for (let start = 0; start < cases.length; start += 5) {
		const chunk = cases.slice(start, start + 5);
		const results = await evaluateColumn([
			...data.map((n) => literal(String(n))),
			...chunk.map(([identifier, args]) => formula(identifier, args)),
		]);
		for (const [index, [identifier, , expected]] of chunk.entries()) {
			const result = results[data.length + index] as { result?: unknown };
			if (typeof expected === "number")
				expect([identifier, Number(result?.result)]).toEqual([
					identifier,
					expect.closeTo(expected, 6),
				]);
			else
				expect([identifier, result?.result]).toEqual([identifier, expected]);
		}
	}
});

test("a created document is written to the kv store", async () => {
	const { pg } = await import("../db");
	const { create } = await import("../services/fusion");
	const rid = create("Persisted sheet");
	await Bun.sleep(300);
	const rows = (await pg`select key from kv where namespace = 'fusion' and key = ${rid}`) as unknown[];
	expect(rows).toHaveLength(1);
});

test("fusion broadcasts collaborator selections and clears them on close", async () => {
	const { body: rid } = await request("/documents/create/v3", "POST", {});
	const peer = (connectionId: string, username: string) => {
		const sent: { type: string; [key: string]: unknown }[] = [];
		const socket = {
			data: { fusionRid: rid, connectionId, username },
			send: (message: string) => sent.push(JSON.parse(message)),
			close: () => {},
		};
		return { socket: socket as never, sent };
	};
	const alice = peer("a", "Alice");
	const bob = peer("b", "Bob");
	fusionSocket.open(alice.socket);
	const selection = { sheetId: "sheet1", row: R1, col: R2 };
	await fusionSocket.message(
		alice.socket,
		JSON.stringify({ type: "setSelection", setSelection: { selection } }),
	);
	expect(alice.sent.some((message) => message.type === "gossip")).toBe(false);
	fusionSocket.open(bob.socket);
	expect(bob.sent[0]).toMatchObject({
		type: "initialState",
		initialState: { otherSelections: { a: { username: "Alice", selection } } },
	});
	const moved = { sheetId: "sheet1", row: R2, col: R1 };
	await fusionSocket.message(
		bob.socket,
		JSON.stringify({ type: "setSelection", setSelection: { selection: moved } }),
	);
	expect(alice.sent.at(-1)).toEqual({
		type: "gossip",
		gossip: {
			type: "otherSelection",
			otherSelection: {
				connectionId: "b",
				selection: { username: "Bob", selection: moved },
			},
		},
	});
	await fusionSocket.message(
		bob.socket,
		JSON.stringify({ type: "setName", setName: { name: "Renamed" } }),
	);
	expect(alice.sent.at(-1)).toMatchObject({
		gossip: { type: "setName", setName: { name: "Renamed" } },
	});
	fusionSocket.close(bob.socket);
	expect(alice.sent.at(-1)).toEqual({
		type: "gossip",
		gossip: {
			type: "otherSelection",
			otherSelection: { connectionId: "b" },
		},
	});
	fusionSocket.close(alice.socket);
});
