import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringifyCsv } from "../lib/csv";
import {
	branches,
	dataDir,
	byRid,
	files,
	flush,
	me,
	notifyTransactionCommit,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import {
	convertWorkbook,
	type WorkbookResult,
	type WorkbookSheet,
} from "../lib/workbook";
import { duckdb } from "../query/connections";
import { quoteString } from "../query/sql";
import { type Ctx, json, type Service } from "../router";

const prefix = "/foundry-file-conversion/api";

type Format = "csv" | "jsonl" | "json" | "parquet" | "workbook";
type Cell = { text: string; value: unknown };
type Table = Omit<WorkbookSheet, "name">;

class ConversionError extends Error {
	errorName: string;
	constructor(errorName: string) {
		super(errorName);
		this.errorName = errorName;
	}
}

const malformed = () => new ConversionError("FileConversion:MalformedFile");

const invalidOptions = () => new ConversionError("FileConversion:InvalidOptions");

const hasMagic = (bytes: Uint8Array, magic: string, offset = 0) =>
	[...magic].every((char, index) => bytes[offset + index] === char.charCodeAt(0));

const extensionOf = (fileName: string) =>
	fileName.match(/\.([^./]+)$/)?.[1]?.toLowerCase() ?? "";

const detectFormat = (bytes: Uint8Array, fileName: string): Format => {
	if (hasMagic(bytes, "PAR1") && hasMagic(bytes, "PAR1", bytes.length - 4))
		return "parquet";
	if (hasMagic(bytes, "PK\u0003\u0004")) return "workbook";
	const extension = extensionOf(fileName);
	if (extension === "parquet") return "parquet";
	if (["csv", "tsv", "tab"].includes(extension)) return "csv";
	if (["jsonl", "ndjson"].includes(extension)) return "jsonl";
	if (extension === "json") return "json";
	return "workbook";
};

const singleChar = (value: string) => {
	if ([...value].length !== 1 || /[\r\n]/.test(value)) throw invalidOptions();
	return value;
};

const optionsOf = (extension: string, params: URLSearchParams) => {
	const fallback = ["tsv", "tab"].includes(extension) ? "\t" : ",";
	const delimiter = singleChar(
		params.get("delimiter")?.replace(/^tab$/, "\t") ?? fallback,
	);
	const quote = singleChar(params.get("quote") ?? '"');
	if (delimiter === quote) throw invalidOptions();
	return { delimiter, quote };
};

const parseDelimited = (text: string, delimiter: string, quote: string) => {
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = "";
	let inQuotes = false;
	let closedQuote = false;
	const endCell = () => {
		row.push(cell);
		cell = "";
		closedQuote = false;
	};
	const endRow = () => {
		if (row.length || cell !== "" || closedQuote) {
			endCell();
			rows.push(row);
		}
		row = [];
	};
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (inQuotes) {
			if (char !== quote) cell += char;
			else if (text[index + 1] === quote) {
				cell += quote;
				index++;
			} else {
				inQuotes = false;
				closedQuote = true;
			}
			continue;
		}
		if (char === quote && cell === "" && !closedQuote) {
			inQuotes = true;
			continue;
		}
		if (char === delimiter) {
			endCell();
			continue;
		}
		if (char === "\n" || char === "\r") {
			if (char === "\r" && text[index + 1] === "\n") index++;
			endRow();
			continue;
		}
		if (closedQuote) throw malformed();
		cell += char;
	}
	if (inQuotes) throw malformed();
	endRow();
	return rows;
};

const uniqueNames = (names: string[]) => {
	const seen = new Map<string, number>();
	return names.map((name) => {
		const count = seen.get(name) ?? 0;
		seen.set(name, count + 1);
		return count ? `${name}_${count + 1}` : name;
	});
};

const typedText = (text: string) => {
	if (/^(true|false)$/i.test(text)) return text.toLowerCase() === "true";
	if (/^[+-]?\d+$/.test(text) || /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text))
		return Number(text);
	return text;
};

const textCell = (text: string): Cell => ({
	text,
	value: text === "" ? null : typedText(text),
});

const textOf = (value: unknown) => {
	if (value === null || value === undefined) return "";
	if (typeof value === "string") return value;
	if (value instanceof Date) return value.toISOString();
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
};

const cellOf = (value: unknown): Cell => ({
	text: textOf(value),
	value: value === "" ? null : value,
});

const numericTypes = ["INTEGER", "LONG", "DOUBLE"];

const kindOf = (value: unknown) => {
	if (value === null || value === undefined) return null;
	if (typeof value === "boolean") return "BOOLEAN";
	if (typeof value === "number") {
		if (!Number.isInteger(value)) return "DOUBLE";
		return Math.abs(value) <= 2147483647 ? "INTEGER" : "LONG";
	}
	return "STRING";
};

const widen = (current: string | null, next: string | null) => {
	if (!next) return current;
	if (!current || current === next) return next;
	if (numericTypes.includes(current) && numericTypes.includes(next))
		return numericTypes[
			Math.max(numericTypes.indexOf(current), numericTypes.indexOf(next))
		];
	return "STRING";
};

const inferFields = (names: string[], records: Cell[][]) =>
	names.map((name, index) => ({
		name,
		type:
			records.reduce<string | null>(
				(type, row) => widen(type, kindOf(row[index]?.value)),
				null,
			) ?? "STRING",
		nullable: true,
	}));

const contentOf = (names: string[], records: Cell[][]) =>
	names.length
		? stringifyCsv([
				names,
				...records.map((row) => row.map((cell) => cell.text)),
			])
		: "";

const tableOf = (names: string[], records: Cell[][]): Table => ({
	content: contentOf(names, records),
	fields: inferFields(names, records),
});

const readDelimited = (
	text: string,
	extension: string,
	params: URLSearchParams,
): Table => {
	const { delimiter, quote } = optionsOf(extension, params);
	const [header = [], ...body] = parseDelimited(text, delimiter, quote);
	const names = uniqueNames(
		header.map((value, index) => value.trim() || `column_${index + 1}`),
	);
	const records = body.map((row) => {
		if (row.length > names.length) throw malformed();
		return names.map((_, index) => textCell(row[index] ?? ""));
	});
	return tableOf(names, records);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const flatten = (
	record: Record<string, unknown>,
	prefix = "",
): [string, unknown][] =>
	Object.entries(record).flatMap(([key, value]): [string, unknown][] => {
		const name = prefix ? `${prefix}.${key}` : key;
		return isRecord(value) ? flatten(value, name) : [[name, value]];
	});

const parseJson = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		throw malformed();
	}
};

const objectsTable = (items: unknown[]): Table => {
	const rows = items.map((item) => {
		if (!isRecord(item)) throw malformed();
		return new Map(flatten(item));
	});
	const names = [...new Set(rows.flatMap((row) => [...row.keys()]))];
	return tableOf(
		names,
		rows.map((row) => names.map((name) => cellOf(row.get(name)))),
	);
};

const readJson = (text: string) => {
	const parsed = parseJson(text);
	if (!Array.isArray(parsed)) throw malformed();
	return objectsTable(parsed);
};

const readJsonl = (text: string) =>
	objectsTable(
		text
			.split(/\r?\n/)
			.filter((line) => line.trim() !== "")
			.map((line) => parseJson(line)),
	);

const duckType = (type: string) => {
	const name = type.toUpperCase();
	if (
		["TINYINT", "SMALLINT", "INTEGER", "INT", "UTINYINT", "USMALLINT"].includes(
			name,
		)
	)
		return "INTEGER";
	if (["BIGINT", "HUGEINT", "UINTEGER", "UBIGINT"].includes(name)) return "LONG";
	if (/^(DOUBLE|FLOAT|REAL|DECIMAL)/.test(name)) return "DOUBLE";
	if (["BOOLEAN", "DATE", "TIMESTAMP"].includes(name)) return name;
	return "STRING";
};

const readParquet = async (bytes: Uint8Array): Promise<Table> => {
	const scratch = join(dataDir, "conversions");
	mkdirSync(scratch, { recursive: true });
	const path = join(scratch, `${crypto.randomUUID()}.parquet`);
	try {
		writeFileSync(path, bytes);
		const result = await duckdb(
			`select * from read_parquet(${quoteString("duckdb", path)})`,
		);
		const names = result.columns.map((column) => column.name);
		return {
			content: contentOf(
				names,
				result.rows.map((row) => row.map((value) => cellOf(value))),
			),
			fields: result.columns.map((column) => ({
				name: column.name,
				type: duckType(column.type),
				nullable: true,
			})),
		};
	} finally {
		rmSync(path, { force: true });
	}
};

const readTable = async (
	format: Format,
	bytes: Uint8Array,
	extension: string,
	params: URLSearchParams,
): Promise<Table> => {
	if (format === "parquet") return readParquet(bytes);
	const text = new TextDecoder().decode(bytes);
	if (format === "json") return readJson(text);
	if (format === "jsonl") return readJsonl(text);
	return readDelimited(text, extension, params);
};

const convertUpload = async (
	data: ArrayBuffer,
	params: URLSearchParams,
): Promise<WorkbookResult> => {
	const bytes = new Uint8Array(data);
	const fileName = params.get("fileName") ?? "Workbook.xlsx";
	const format = detectFormat(bytes, fileName);
	if (format === "workbook") return convertWorkbook(data);
	try {
		const table = await readTable(
			format,
			bytes,
			extensionOf(fileName),
			params,
		);
		return { sheets: [{ name: "Sheet1", ...table }] };
	} catch (error) {
		const errorName =
			error instanceof ConversionError
				? error.errorName
				: "FileConversion:MalformedFile";
		return { status: 400, errorName };
	}
};

const markingsParam = (url: URL) =>
	url.searchParams
		.getAll("marking")
		.flatMap((value) => value.split(","))
		.map((value) => value.trim())
		.filter(Boolean);

export default {
	name: "foundry-file-conversion",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.method !== "POST") return;
		const path = ctx.path.slice(prefix.length);
		const existing = path.match(
			/^\/excel\/v2\/import\/existing\/datasets\/([^/]+)$/,
		);
		const options = path === "/excel/v2/import/options";
		if (!options && !existing && path !== "/excel/v2/import/new") return;
		const datasetRid = existing ? decodeURIComponent(existing[1]) : undefined;
		const parentRid = ctx.url.searchParams.get("parentRid");
		if (datasetRid && byRid(datasetRid)?.type !== "dataset")
			return json(
				{ errorCode: "NOT_FOUND", errorName: "ExcelV2Service:DatasetNotFound" },
				{ status: 404 },
			);
		if (!options && !existing && !byRid(parentRid ?? ""))
			return json(
				{ errorCode: "NOT_FOUND", errorName: "ExcelV2Service:ParentNotFound" },
				{ status: 404 },
			);
		const data = await ctx.req.arrayBuffer();
		if (!data.byteLength)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "ExcelV2Service:InvalidWorkbookSize",
				},
				{ status: 400 },
			);
		const converted = await convertUpload(data, ctx.url.searchParams);
		if ("errorName" in converted)
			return json(
				{ errorCode: "INVALID_ARGUMENT", errorName: converted.errorName },
				{ status: converted.status },
			);
		const sheets: WorkbookSheet[] = converted.sheets;
		if (options) return json({ sheetNames: sheets.map((sheet) => sheet.name) });
		const selected = existing
			? [ctx.url.searchParams.get("selectedSheet") ?? sheets[0]?.name]
			: ctx.url.searchParams.getAll("selectedSheets");
		const names = selected.length
			? selected
			: sheets.map((sheet) => sheet.name);
		if (names.some((name) => !sheets.some((sheet) => sheet.name === name)))
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "ExcelV2Service:SheetNotFound",
				},
				{ status: 400 },
			);
		const branchId = ctx.url.searchParams.get("branchId") ?? "master";
		const fileName = ctx.url.searchParams.get("fileName") ?? "Workbook.xlsx";
		const markings = markingsParam(ctx.url);
		const createdDatasets: { rid: string; name: string }[] = [];
		const importedRids: string[] = [];
		const transactionType = ctx.url.searchParams.get("isAppendTransaction") === "true" ? "APPEND" : "SNAPSHOT";
		for (const sheet of sheets.filter((sheet) => names.includes(sheet.name))) {
			const rid =
				datasetRid ?? `ri.foundry.main.dataset.${crypto.randomUUID()}`;
			const timestamp = new Date().toISOString();
			const name = `${fileName.replace(/\.[^.]+$/, "")}${sheets.length > 1 ? `_${sheet.name}` : ""}`;
			if (!datasetRid) {
				resources.push({
					rid,
					name,
					type: "dataset",
					parent: parentRid,
					createdBy: me.id,
					createdAt: timestamp,
					updatedAt: timestamp,
					markings,
				});
				createdDatasets.push({ rid, name });
			}
			if (
				!branches.some(
					(branch) => branch.datasetRid === rid && branch.id === branchId,
				)
			)
				branches.push({
					id: branchId,
					rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
					datasetRid: rid,
					parentBranchId: null,
					createdAt: timestamp,
				});
			const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
			transactions.push({
				rid: transactionRid,
				datasetRid: rid,
				branchId,
				status: "COMMITTED",
				type: transactionType,
				startedAt: timestamp,
				closedAt: timestamp,
			});
			files.push({
				datasetRid: rid,
				transactionRid,
				path: `data_${crypto.randomUUID()}.csv`,
				content: sheet.content,
				sizeBytes: Buffer.byteLength(sheet.content),
			});
			const schema = schemas.find(
				(schema) => schema.datasetRid === rid && schema.branchId === branchId,
			);
			if (schema) schema.fields = sheet.fields;
			if (!schema)
				schemas.push({ datasetRid: rid, branchId, fields: sheet.fields });
			importedRids.push(rid);
		}
		await flush();
		for (const rid of importedRids)
			notifyTransactionCommit(rid, { branch: branchId, transactionType });
		if (existing) return new Response(null, { status: 204 });
		return json({ createdDatasets });
	},
} satisfies Service;
