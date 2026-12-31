import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, inflateRawSync } from "node:zlib";
import { DuckDBInstance } from "@duckdb/node-api";
import * as XLSX from "xlsx";
import type { Row } from "../connectors";
import { ConfigError, flatten, toRows } from "./core";

export const formats = [
	"auto",
	"csv",
	"tsv",
	"json",
	"jsonl",
	"parquet",
	"avro",
	"xlsx",
	"text",
] as const;

export type Format = (typeof formats)[number];

export type FormatOptions = {
	delimiter?: string;
	header: boolean;
	recordPath?: string;
	sheet?: string;
	limit: number;
};

export const isGzip = (name: string) => /\.gz$/i.test(name);

export const formatOf = (name: string, requested: string): Exclude<Format, "auto"> => {
	if (requested && requested !== "auto") return requested as Exclude<Format, "auto">;
	const base = name.replace(/\.gz$/i, "").toLowerCase();
	const ext = base.slice(base.lastIndexOf(".") + 1);
	if (ext === "csv") return "csv";
	if (ext === "tsv" || ext === "tab") return "tsv";
	if (ext === "json") return "json";
	if (ext === "jsonl" || ext === "ndjson") return "jsonl";
	if (ext === "parquet" || ext === "pq") return "parquet";
	if (ext === "avro") return "avro";
	if (ext === "xlsx" || ext === "xlsm" || ext === "xls") return "xlsx";
	if (ext === "txt" || ext === "log") return "text";
	throw new ConfigError(
		`cannot tell the format of ${name}, set config.format to one of ${formats.join(", ")}`,
	);
};

export const isDataFile = (name: string) => {
	try {
		formatOf(name, "auto");
		return true;
	} catch {
		return false;
	}
};

export const parseDelimited = (input: string, delimiter: string) => {
	const text = input.replace(/^﻿/, "");
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = "";
	let quoted = false;
	let wasQuoted = false;
	const endRow = () => {
		row.push(cell);
		if (row.length > 1 || row[0] !== "" || wasQuoted) rows.push(row);
		row = [];
		cell = "";
		wasQuoted = false;
	};
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c !== '"') {
				cell += c;
				continue;
			}
			if (text[i + 1] === '"') {
				cell += '"';
				i++;
				continue;
			}
			quoted = false;
			continue;
		}
		if (c === '"' && cell === "") {
			quoted = true;
			wasQuoted = true;
			continue;
		}
		if (c === delimiter) {
			row.push(cell);
			cell = "";
			wasQuoted = false;
			continue;
		}
		if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			endRow();
			continue;
		}
		cell += c;
	}
	if (cell !== "" || row.length || wasQuoted) endRow();
	return rows;
};

const uniqueNames = (names: string[]) => {
	const seen = new Map<string, number>();
	return names.map((raw, i) => {
		const base = raw.trim() || `column_${i + 1}`;
		const count = seen.get(base) ?? 0;
		seen.set(base, count + 1);
		return count === 0 ? base : `${base}_${count + 1}`;
	});
};

const csvRows = (bytes: Uint8Array, opts: FormatOptions, delimiter: string): Row[] => {
	const cells = parseDelimited(new TextDecoder().decode(bytes), delimiter);
	if (cells.length === 0) return [];
	const names = opts.header
		? uniqueNames(cells[0])
		: cells[0].map((_, i) => `column_${i + 1}`);
	return cells.slice(opts.header ? 1 : 0, (opts.header ? 1 : 0) + opts.limit).map((line) => {
		const row: Row = {};
		names.forEach((name, i) => {
			row[name] = line[i] === undefined || line[i] === "" ? null : line[i];
		});
		return row;
	});
};

const pathGet = (value: unknown, path: string): unknown => {
	let cur = value;
	for (const part of path.split(".").filter(Boolean)) {
		if (cur === null || cur === undefined) return undefined;
		cur = Array.isArray(cur)
			? cur[Number(part)]
			: (cur as Record<string, unknown>)[part];
	}
	return cur;
};

const objectsToRows = (items: unknown[], limit: number): Row[] =>
	toRows(
		items.slice(0, limit).map((item) => flatten(item)),
	);

const jsonRows = (bytes: Uint8Array, opts: FormatOptions): Row[] => {
	let parsed: unknown;
	try {
		parsed = JSON.parse(new TextDecoder().decode(bytes));
	} catch (e) {
		throw new Error(`invalid json: ${(e as Error).message}`);
	}
	const target = opts.recordPath ? pathGet(parsed, opts.recordPath) : parsed;
	if (Array.isArray(target)) return objectsToRows(target, opts.limit);
	if (target === undefined || target === null)
		throw new ConfigError(`config.recordPath ${opts.recordPath ?? ""} matched nothing`);
	return objectsToRows([target], opts.limit);
};

const jsonlRows = (bytes: Uint8Array, opts: FormatOptions): Row[] => {
	const items: unknown[] = [];
	const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
	for (const [i, line] of lines.entries()) {
		if (!line.trim()) continue;
		try {
			items.push(JSON.parse(line));
		} catch {
			throw new Error(`invalid json on line ${i + 1}`);
		}
		if (items.length >= opts.limit) break;
	}
	return objectsToRows(items, opts.limit);
};

const textRows = (bytes: Uint8Array, opts: FormatOptions): Row[] =>
	new TextDecoder()
		.decode(bytes)
		.split(/\r?\n/)
		.filter((line) => line !== "")
		.slice(0, opts.limit)
		.map((line) => ({ line }));

const xlsxRows = (bytes: Uint8Array, opts: FormatOptions): Row[] => {
	const book = XLSX.read(bytes, { type: "array", cellDates: true });
	const name = opts.sheet || book.SheetNames[0];
	const sheet = book.Sheets[name];
	if (!sheet) throw new ConfigError(`sheet not found: ${name}`);
	const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
		defval: null,
		raw: true,
		...(opts.header ? {} : { header: 1 }),
	});
	if (!opts.header)
		return toRows(
			(records as unknown as unknown[][])
				.slice(0, opts.limit)
				.map((cells) => Object.fromEntries(cells.map((v, i) => [`column_${i + 1}`, v]))),
		);
	return toRows(records.slice(0, opts.limit));
};

const numericKind =
	/^(BIGINT|HUGEINT|UBIGINT|INTEGER|SMALLINT|TINYINT|UINTEGER|USMALLINT|UTINYINT|FLOAT|DOUBLE|REAL|DECIMAL)/;

const parquetRows = async (bytes: Uint8Array, opts: FormatOptions): Promise<Row[]> => {
	const dir = mkdtempSync(join(tmpdir(), "fossantir-parquet-"));
	const file = join(dir, "data.parquet");
	writeFileSync(file, bytes);
	const instance = await DuckDBInstance.create(":memory:");
	const connection = await instance.connect();
	try {
		const reader = await connection.runAndReadAll(
			`select * from read_parquet('${file.replace(/'/g, "''")}') limit ${opts.limit}`,
		);
		const kinds = reader.columnTypes().map((t) => t.toString());
		const names = reader.columnNames();
		const records = reader.getRowObjectsJson() as Record<string, unknown>[];
		return toRows(
			records.map((record) => {
				const out: Record<string, unknown> = {};
				names.forEach((name, i) => {
					const value = record[name];
					const n = typeof value === "string" ? Number(value) : Number.NaN;
					out[name] =
						typeof value === "string" &&
						numericKind.test(kinds[i]) &&
						!Number.isNaN(n) &&
						(Number.isSafeInteger(n) || /[.eE]/.test(value))
							? n
							: value;
				});
				return out;
			}),
		);
	} finally {
		connection.closeSync();
		instance.closeSync();
		rmSync(dir, { recursive: true, force: true });
	}
};

type AvroSchema =
	| string
	| AvroSchema[]
	| {
			type: string;
			name?: string;
			fields?: Array<{ name: string; type: AvroSchema }>;
			items?: AvroSchema;
			values?: AvroSchema;
			symbols?: string[];
			size?: number;
			logicalType?: string;
	  };

class AvroReader {
	pos = 0;
	constructor(readonly buf: Uint8Array) {}
	byte() {
		if (this.pos >= this.buf.length) throw new Error("unexpected end of avro data");
		return this.buf[this.pos++];
	}
	long(): bigint {
		let shift = 0n;
		let result = 0n;
		while (true) {
			const b = this.byte();
			result |= BigInt(b & 0x7f) << shift;
			if ((b & 0x80) === 0) break;
			shift += 7n;
			if (shift > 70n) throw new Error("avro varint too long");
		}
		return (result >> 1n) ^ -(result & 1n);
	}
	int() {
		return Number(this.long());
	}
	bytes() {
		const length = this.int();
		if (length < 0 || this.pos + length > this.buf.length)
			throw new Error("invalid avro length");
		const out = this.buf.subarray(this.pos, this.pos + length);
		this.pos += length;
		return out;
	}
	string() {
		return new TextDecoder().decode(this.bytes());
	}
	view() {
		return new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
	}
	float() {
		const v = this.view().getFloat32(this.pos, true);
		this.pos += 4;
		return v;
	}
	double() {
		const v = this.view().getFloat64(this.pos, true);
		this.pos += 8;
		return v;
	}
}

const logical = (schema: AvroSchema, value: unknown): unknown => {
	if (typeof schema !== "object" || Array.isArray(schema) || !schema.logicalType)
		return value;
	if (schema.logicalType === "timestamp-millis" && typeof value === "number")
		return new Date(value);
	if (schema.logicalType === "timestamp-micros" && typeof value === "number")
		return new Date(value / 1000);
	if (schema.logicalType === "date" && typeof value === "number")
		return new Date(value * 86400000);
	return value;
};

const avroValue = (
	schema: AvroSchema,
	r: AvroReader,
	names: Map<string, AvroSchema>,
): unknown => {
	if (Array.isArray(schema)) {
		const branch = schema[r.int()];
		if (branch === undefined) throw new Error("invalid avro union branch");
		return avroValue(branch, r, names);
	}
	const type = typeof schema === "string" ? schema : schema.type;
	if (typeof schema === "string" && names.has(schema))
		return avroValue(names.get(schema) as AvroSchema, r, names);
	switch (type) {
		case "null":
			return null;
		case "boolean":
			return r.byte() !== 0;
		case "int":
			return logical(schema, r.int());
		case "long": {
			const v = r.long();
			return logical(
				schema,
				Number.isSafeInteger(Number(v)) ? Number(v) : v.toString(),
			);
		}
		case "float":
			return r.float();
		case "double":
			return r.double();
		case "string":
			return r.string();
		case "bytes":
			return Buffer.from(r.bytes()).toString("hex");
		case "fixed": {
			const size = (schema as { size: number }).size;
			const out = r.buf.subarray(r.pos, r.pos + size);
			r.pos += size;
			return Buffer.from(out).toString("hex");
		}
		case "enum": {
			const symbols = (schema as { symbols: string[] }).symbols;
			return symbols[r.int()];
		}
		case "array": {
			const items = (schema as { items: AvroSchema }).items;
			const out: unknown[] = [];
			while (true) {
				let count = r.int();
				if (count === 0) break;
				if (count < 0) {
					count = -count;
					r.long();
				}
				for (let i = 0; i < count; i++) out.push(avroValue(items, r, names));
			}
			return out;
		}
		case "map": {
			const values = (schema as { values: AvroSchema }).values;
			const out: Record<string, unknown> = {};
			while (true) {
				let count = r.int();
				if (count === 0) break;
				if (count < 0) {
					count = -count;
					r.long();
				}
				for (let i = 0; i < count; i++) out[r.string()] = avroValue(values, r, names);
			}
			return out;
		}
		case "record": {
			const record = schema as {
				name?: string;
				fields: Array<{ name: string; type: AvroSchema }>;
			};
			if (record.name) names.set(record.name, schema);
			const out: Record<string, unknown> = {};
			for (const field of record.fields) out[field.name] = avroValue(field.type, r, names);
			return out;
		}
		default:
			throw new Error(`unsupported avro type ${type}`);
	}
};

const avroRows = (bytes: Uint8Array, opts: FormatOptions): Row[] => {
	const r = new AvroReader(bytes);
	if (
		bytes.length < 4 ||
		bytes[0] !== 0x4f ||
		bytes[1] !== 0x62 ||
		bytes[2] !== 0x6a ||
		bytes[3] !== 1
	)
		throw new Error("not an avro container file");
	r.pos = 4;
	const meta = new Map<string, Uint8Array>();
	while (true) {
		let count = r.int();
		if (count === 0) break;
		if (count < 0) {
			count = -count;
			r.long();
		}
		for (let i = 0; i < count; i++) meta.set(r.string(), r.bytes());
	}
	const schemaBytes = meta.get("avro.schema");
	if (!schemaBytes) throw new Error("avro file has no schema");
	const schema = JSON.parse(new TextDecoder().decode(schemaBytes)) as AvroSchema;
	const codec = new TextDecoder().decode(meta.get("avro.codec") ?? new Uint8Array());
	if (codec && codec !== "null" && codec !== "deflate")
		throw new Error(`unsupported avro codec ${codec}`);
	const marker = r.buf.subarray(r.pos, r.pos + 16);
	r.pos += 16;
	const items: unknown[] = [];
	const names = new Map<string, AvroSchema>();
	while (r.pos < r.buf.length && items.length < opts.limit) {
		const count = r.int();
		const raw = r.bytes();
		const block = codec === "deflate" ? new Uint8Array(inflateRawSync(raw)) : raw;
		const br = new AvroReader(block);
		for (let i = 0; i < count && items.length < opts.limit; i++)
			items.push(avroValue(schema, br, names));
		const sync = r.buf.subarray(r.pos, r.pos + 16);
		r.pos += 16;
		if (Buffer.compare(Buffer.from(sync), Buffer.from(marker)) !== 0)
			throw new Error("avro sync marker mismatch");
	}
	return objectsToRows(items, opts.limit);
};

export const parseFormat = async (
	bytes: Uint8Array,
	format: Exclude<Format, "auto">,
	opts: FormatOptions,
): Promise<Row[]> => {
	switch (format) {
		case "csv":
			return csvRows(bytes, opts, opts.delimiter || ",");
		case "tsv":
			return csvRows(bytes, opts, opts.delimiter || "\t");
		case "json":
			return jsonRows(bytes, opts);
		case "jsonl":
			return jsonlRows(bytes, opts);
		case "parquet":
			return parquetRows(bytes, opts);
		case "avro":
			return avroRows(bytes, opts);
		case "xlsx":
			return xlsxRows(bytes, opts);
		case "text":
			return textRows(bytes, opts);
	}
};

export const gunzip = (bytes: Uint8Array, maxBytes: number) =>
	new Uint8Array(gunzipSync(bytes, { maxOutputLength: maxBytes }));
