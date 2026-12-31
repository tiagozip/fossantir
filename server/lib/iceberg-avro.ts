import { randomBytes } from "node:crypto";

export type AvroType =
	| "int"
	| "long"
	| "string"
	| { type: "record"; name: string; fields: AvroField[] }
	| ["null", "int" | "long" | "string"];

export type AvroField = {
	name: string;
	type: AvroType;
	"field-id"?: number;
	default?: null;
};

export type AvroRecord = Extract<AvroType, { type: "record" }>;

const varint = (value: bigint) => {
	let zigzag = (value << 1n) ^ (value >> 63n);
	const out: number[] = [];
	while (zigzag >= 0x80n) {
		out.push(Number(zigzag & 0x7fn) | 0x80);
		zigzag >>= 7n;
	}
	out.push(Number(zigzag));
	return Buffer.from(out);
};

const text = (value: string) => {
	const buffer = Buffer.from(value, "utf8");
	return Buffer.concat([varint(BigInt(buffer.length)), buffer]);
};

const encode = (type: AvroType, value: unknown): Buffer => {
	if (type === "int" || type === "long") return varint(BigInt(value as number));
	if (type === "string") return text(String(value));
	if (Array.isArray(type)) {
		if (value === null || value === undefined) return varint(0n);
		return Buffer.concat([varint(1n), encode(type[1], value)]);
	}
	const record = value as Record<string, unknown>;
	return Buffer.concat(
		type.fields.map((field) => encode(field.type, record[field.name])),
	);
};

export const avroFile = (
	schema: AvroRecord,
	records: Record<string, unknown>[],
	metadata: Record<string, string>,
) => {
	const entries = Object.entries({
		"avro.schema": JSON.stringify(schema),
		"avro.codec": "null",
		...metadata,
	});
	const sync = randomBytes(16);
	const block = Buffer.concat(records.map((record) => encode(schema, record)));
	return Buffer.concat([
		Buffer.from([0x4f, 0x62, 0x6a, 0x01]),
		varint(BigInt(entries.length)),
		...entries.flatMap(([key, value]) => [text(key), text(value)]),
		varint(0n),
		sync,
		...(records.length
			? [
					varint(BigInt(records.length)),
					varint(BigInt(block.length)),
					block,
					sync,
				]
			: []),
	]);
};
