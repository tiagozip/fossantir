import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCsv } from "../lib/csv";
import { files, schemas } from "../lib/store";
import { writeXlsx } from "../lib/xlsx-writer";
import type { Ctx } from "../router";
import service from "../services/foundry-file-conversion";
import { duckdb } from "../query/connections";
import { quoteString } from "../query/sql";

const parentRid = "ri.compass.main.folder.home";

const toArrayBuffer = (bytes: Uint8Array | Buffer) =>
	bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

const importNew = (
	body: ArrayBuffer,
	fileName: string,
	query: Record<string, string | string[]> = {},
) => {
	const url = new URL(
		"http://localhost/foundry-file-conversion/api/excel/v2/import/new",
	);
	url.searchParams.append("parentRid", parentRid);
	url.searchParams.append("fileName", fileName);
	for (const [key, value] of Object.entries(query))
		for (const item of Array.isArray(value) ? value : [value])
			url.searchParams.append(key, item);
	const ctx = {
		path: url.pathname,
		url,
		method: "POST",
		req: { arrayBuffer: async () => body },
		body: async () => ({}),
	} as unknown as Ctx;
	return service.handle(ctx) as Promise<Response>;
};

const importedTable = async (
	body: ArrayBuffer,
	fileName: string,
	query: Record<string, string | string[]> = {},
) => {
	const res = await importNew(body, fileName, query);
	const json = await res.json();
	const rid = json.createdDatasets?.[0]?.rid as string | undefined;
	return {
		status: res.status,
		json,
		rows: rid
			? parseCsv(
					files.find((file) => file.datasetRid === rid)?.content ?? "",
				)
			: [],
		fields: rid
			? schemas.find((schema) => schema.datasetRid === rid)?.fields ?? []
			: [],
	};
};

const text = (value: string) => toArrayBuffer(new TextEncoder().encode(value));

test("csv with a semicolon delimiter, single-quote quotes and a quoted newline", async () => {
	const table = await importedTable(
		text("id;note;score;active\n1;'line one\nline two';2.5;true\n2;plain;3;false\n"),
		"survey.csv",
		{ delimiter: ";", quote: "'" },
	);
	expect(table.status).toBe(200);
	expect(table.rows).toEqual([
		["id", "note", "score", "active"],
		["1", "line one\nline two", "2.5", "true"],
		["2", "plain", "3", "false"],
	]);
	expect(table.fields).toEqual([
		{ name: "id", type: "INTEGER", nullable: true },
		{ name: "note", type: "STRING", nullable: true },
		{ name: "score", type: "DOUBLE", nullable: true },
		{ name: "active", type: "BOOLEAN", nullable: true },
	]);
});

test("tsv infers a tab delimiter from the extension", async () => {
	const table = await importedTable(text("a\tb\n1\tx\n"), "tabs.tsv");
	expect(table.rows).toEqual([
		["a", "b"],
		["1", "x"],
	]);
	expect(table.fields.map((field) => field.type)).toEqual(["INTEGER", "STRING"]);
});

test("csv fields with doubled quotes and a mixed numeric column falls back to string", async () => {
	const table = await importedTable(
		text('name,code\n"say ""hi""",001\nbob,x\n'),
		"quotes.csv",
	);
	expect(table.rows[1]).toEqual(['say "hi"', "001"]);
	expect(table.fields[1]).toEqual({ name: "code", type: "STRING", nullable: true });
});

test("jsonl flattens nested objects and widens integer columns to doubles", async () => {
	const table = await importedTable(
		text(
			[
				'{"id":1,"user":{"name":"ada","age":36},"tags":["x","y"]}',
				'{"id":2,"user":{"name":"lin"},"ratio":0.5}',
				"",
			].join("\n"),
		),
		"events.jsonl",
	);
	expect(table.rows).toEqual([
		["id", "user.name", "user.age", "tags", "ratio"],
		["1", "ada", "36", '["x","y"]', ""],
		["2", "lin", "", "", "0.5"],
	]);
	expect(table.fields).toEqual([
		{ name: "id", type: "INTEGER", nullable: true },
		{ name: "user.name", type: "STRING", nullable: true },
		{ name: "user.age", type: "INTEGER", nullable: true },
		{ name: "tags", type: "STRING", nullable: true },
		{ name: "ratio", type: "DOUBLE", nullable: true },
	]);
});

test("json array of objects converts to a table with boolean and integer types", async () => {
	const table = await importedTable(
		text('[{"city":"denver","pop":715000,"capital":true},{"city":"boise","pop":235000,"capital":true}]'),
		"cities.json",
	);
	expect(table.rows).toEqual([
		["city", "pop", "capital"],
		["denver", "715000", "true"],
		["boise", "235000", "true"],
	]);
	expect(table.fields.map((field) => field.type)).toEqual([
		"STRING",
		"INTEGER",
		"BOOLEAN",
	]);
});

test("xlsx still converts through the SheetJS workbook path", async () => {
	const body = toArrayBuffer(
		writeXlsx([
			{
				name: "Data",
				rows: [
					["name", "count"],
					["alpha", 1],
				],
			},
		]),
	);
	const table = await importedTable(body, "Book.xlsx");
	expect(table.rows).toEqual([
		["name", "count"],
		["alpha", "1"],
	]);
});

test("parquet is read through duckdb with declared types", async () => {
	const root = mkdtempSync(join(tmpdir(), "fossantir-fixture-"));
	const path = join(root, "fixture.parquet");
	await duckdb(
		`copy (select 7::INTEGER as id, 'alpha' as name, 2.5::DOUBLE as score, true as active) to ${quoteString("duckdb", path)} (format parquet)`,
		[],
		[],
		undefined,
		root,
	);
	const bytes = await Bun.file(path).arrayBuffer();
	const table = await importedTable(bytes, "fixture.parquet");
	expect(table.status).toBe(200);
	expect(table.rows).toEqual([
		["id", "name", "score", "active"],
		["7", "alpha", "2.5", "true"],
	]);
	expect(table.fields).toEqual([
		{ name: "id", type: "INTEGER", nullable: true },
		{ name: "name", type: "STRING", nullable: true },
		{ name: "score", type: "DOUBLE", nullable: true },
		{ name: "active", type: "BOOLEAN", nullable: true },
	]);
});

test("malformed json is a conjure 400", async () => {
	const res = await importNew(text('[{"a":1},'), "broken.json");
	expect(res.status).toBe(400);
	expect(await res.json()).toEqual({
		errorCode: "INVALID_ARGUMENT",
		errorName: "FileConversion:MalformedFile",
		errorInstanceId: expect.any(String),
		parameters: {},
	});
});

test("malformed jsonl line is a conjure 400", async () => {
	const res = await importNew(text('{"a":1}\nnot json\n'), "broken.jsonl");
	expect(res.status).toBe(400);
	expect((await res.json()).errorName).toBe("FileConversion:MalformedFile");
});

test("json whose top level is not an array is a conjure 400", async () => {
	const res = await importNew(text('{"a":1}'), "object.json");
	expect(res.status).toBe(400);
});

test("unterminated csv quote is a conjure 400", async () => {
	const res = await importNew(text('a,b\n1,"open\n'), "open.csv");
	expect(res.status).toBe(400);
	expect((await res.json()).errorName).toBe("FileConversion:MalformedFile");
});

test("csv row wider than its header is a conjure 400", async () => {
	const res = await importNew(text("a,b\n1,2,3\n"), "wide.csv");
	expect(res.status).toBe(400);
});

test("unreadable parquet bytes are a conjure 400", async () => {
	const res = await importNew(text("definitely not parquet"), "bad.parquet");
	expect(res.status).toBe(400);
	expect((await res.json()).errorName).toBe("FileConversion:MalformedFile");
});

test("an invalid delimiter option is a conjure 400", async () => {
	const res = await importNew(text("a,b\n1,2\n"), "pipes.csv", {
		delimiter: "||",
	});
	expect(res.status).toBe(400);
	expect((await res.json()).errorName).toBe("FileConversion:InvalidOptions");
});

test("sheet names for a csv upload", async () => {
	const url = new URL(
		"http://localhost/foundry-file-conversion/api/excel/v2/import/options?fileName=a.csv",
	);
	const ctx = {
		path: url.pathname,
		url,
		method: "POST",
		req: { arrayBuffer: async () => text("a,b\n1,2\n") },
		body: async () => ({}),
	} as unknown as Ctx;
	const res = (await service.handle(ctx)) as Response;
	expect(await res.json()).toEqual({ sheetNames: ["Sheet1"] });
});
