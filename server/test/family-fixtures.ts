import { deflateRawSync } from "node:zlib";
import { DuckDBInstance } from "@duckdb/node-api";
import * as XLSX from "xlsx";

const zigzag = (value: bigint) => {
	let z = (value << 1n) ^ (value >> 63n);
	const out: number[] = [];
	while (z >= 0x80n) {
		out.push(Number(z & 0x7fn) | 0x80);
		z >>= 7n;
	}
	out.push(Number(z));
	return Buffer.from(out);
};

const str = (value: string) => {
	const b = Buffer.from(value, "utf8");
	return Buffer.concat([zigzag(BigInt(b.length)), b]);
};

type Field = { name: string; type: unknown };

const encode = (type: unknown, value: unknown): Buffer => {
	if (Array.isArray(type)) {
		const index = value === null || value === undefined ? type.indexOf("null") : type.findIndex((t) => t !== "null");
		return Buffer.concat([zigzag(BigInt(index)), index === type.indexOf("null") ? Buffer.alloc(0) : encode(type[index], value)]);
	}
	const kind = typeof type === "string" ? type : (type as { type: string }).type;
	if (kind === "long" || kind === "int") return zigzag(BigInt(value as number));
	if (kind === "string") return str(String(value));
	if (kind === "boolean") return Buffer.from([value ? 1 : 0]);
	if (kind === "double") {
		const b = Buffer.alloc(8);
		b.writeDoubleLE(value as number);
		return b;
	}
	if (kind === "array") {
		const items = (type as { items: unknown }).items;
		const list = value as unknown[];
		return Buffer.concat([
			...(list.length ? [zigzag(BigInt(list.length)), ...list.map((v) => encode(items, v))] : []),
			zigzag(0n),
		]);
	}
	if (kind === "record") {
		const record = value as Record<string, unknown>;
		return Buffer.concat(
			(type as { fields: Field[] }).fields.map((f) => encode(f.type, record[f.name])),
		);
	}
	throw new Error(`fixture cannot encode ${kind}`);
};

export const avroBytes = (
	fields: Field[],
	records: Record<string, unknown>[],
	codec: "null" | "deflate" = "null",
) => {
	const schema = { type: "record", name: "row", fields };
	const sync = Buffer.from("0123456789abcdef");
	const meta: Array<[string, string]> = [
		["avro.schema", JSON.stringify(schema)],
		["avro.codec", codec],
	];
	const body = Buffer.concat(records.map((r) => encode(schema, r)));
	const block = codec === "deflate" ? deflateRawSync(body) : body;
	return new Uint8Array(
		Buffer.concat([
			Buffer.from([0x4f, 0x62, 0x6a, 0x01]),
			zigzag(BigInt(meta.length)),
			...meta.flatMap(([k, v]) => [str(k), str(v)]),
			zigzag(0n),
			sync,
			zigzag(BigInt(records.length)),
			zigzag(BigInt(block.length)),
			block,
			sync,
		]),
	);
};

export const xlsxBytes = (sheets: Record<string, unknown[][]>) => {
	const book = XLSX.utils.book_new();
	for (const [name, rows] of Object.entries(sheets))
		XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
	return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
};

export const writeParquet = async (path: string, selectSql: string) => {
	const instance = await DuckDBInstance.create(":memory:");
	const connection = await instance.connect();
	await connection.run(`copy (${selectSql}) to '${path}' (format parquet)`);
	connection.closeSync();
	instance.closeSync();
};
