export class ObjectId {
	constructor(readonly hex: string) {}
	toString() {
		return this.hex;
	}
}

export class Int64 {
	constructor(readonly value: bigint) {}
}

export class Decimal128 {
	constructor(readonly bytes: Uint8Array) {}
	toString() {
		const lo = new DataView(this.bytes.buffer, this.bytes.byteOffset, 16).getBigUint64(0, true);
		const hi = new DataView(this.bytes.buffer, this.bytes.byteOffset, 16).getBigUint64(8, true);
		const sign = hi >> 63n ? "-" : "";
		const combination = Number((hi >> 58n) & 0x1fn);
		if (combination === 0x1f) return "NaN";
		if (combination === 0x1e) return `${sign}Infinity`;
		let exponent: number;
		let high: bigint;
		if (combination >> 3 === 3) {
			exponent = Number((hi >> 47n) & 0x3fffn);
			high = (hi & 0x7fffffffffffn) | 0x2000000000000n;
		} else {
			exponent = Number((hi >> 49n) & 0x3fffn);
			high = hi & 0x1ffffffffffffn;
		}
		const coefficient = ((high << 64n) | lo).toString();
		const scale = exponent - 6176;
		if (scale === 0) return `${sign}${coefficient}`;
		if (scale > 0) return `${sign}${coefficient}${"0".repeat(scale)}`;
		const digits = coefficient.padStart(-scale + 1, "0");
		return `${sign}${digits.slice(0, digits.length + scale)}.${digits.slice(digits.length + scale)}`;
	}
}

export type BsonValue =
	| null
	| boolean
	| number
	| string
	| bigint
	| Date
	| Uint8Array
	| ObjectId
	| Int64
	| Decimal128
	| BsonValue[]
	| { [key: string]: BsonValue };

const cstring = (s: string) => {
	if (s.includes("\0")) throw new Error("bson key contains a null byte");
	return Buffer.concat([Buffer.from(s, "utf8"), Buffer.from([0])]);
};

const element = (key: string, value: BsonValue): Buffer => {
	const name = cstring(key);
	const tag = (t: number, body: Buffer) => Buffer.concat([Buffer.from([t]), name, body]);
	if (value === null) return tag(0x0a, Buffer.alloc(0));
	if (typeof value === "boolean") return tag(0x08, Buffer.from([value ? 1 : 0]));
	if (typeof value === "string") {
		const b = Buffer.from(value, "utf8");
		const len = Buffer.alloc(4);
		len.writeInt32LE(b.length + 1);
		return tag(0x02, Buffer.concat([len, b, Buffer.from([0])]));
	}
	if (typeof value === "number") {
		if (Number.isInteger(value) && value >= -2147483648 && value <= 2147483647) {
			const b = Buffer.alloc(4);
			b.writeInt32LE(value);
			return tag(0x10, b);
		}
		const b = Buffer.alloc(8);
		b.writeDoubleLE(value);
		return tag(0x01, b);
	}
	if (typeof value === "bigint" || value instanceof Int64) {
		const b = Buffer.alloc(8);
		b.writeBigInt64LE(value instanceof Int64 ? value.value : value);
		return tag(0x12, b);
	}
	if (value instanceof Date) {
		const b = Buffer.alloc(8);
		b.writeBigInt64LE(BigInt(value.getTime()));
		return tag(0x09, b);
	}
	if (value instanceof ObjectId) return tag(0x07, Buffer.from(value.hex, "hex"));
	if (value instanceof Decimal128) return tag(0x13, Buffer.from(value.bytes));
	if (value instanceof Uint8Array) {
		const len = Buffer.alloc(4);
		len.writeInt32LE(value.length);
		return tag(0x05, Buffer.concat([len, Buffer.from([0]), Buffer.from(value)]));
	}
	if (Array.isArray(value))
		return tag(
			0x04,
			encode(Object.fromEntries(value.map((v, i) => [String(i), v]))),
		);
	return tag(0x03, encode(value as { [key: string]: BsonValue }));
};

export const encode = (doc: { [key: string]: BsonValue }): Buffer => {
	const body = Buffer.concat(
		Object.entries(doc)
			.filter(([, v]) => v !== undefined)
			.map(([k, v]) => element(k, v)),
	);
	const out = Buffer.alloc(4 + body.length + 1);
	out.writeInt32LE(out.length, 0);
	body.copy(out, 4);
	return out;
};

export const decode = (buf: Uint8Array, offset = 0): { [key: string]: BsonValue } => {
	const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
	return readDoc(b, offset).doc;
};

const readDoc = (b: Buffer, start: number): { doc: { [key: string]: BsonValue }; end: number } => {
	const size = b.readInt32LE(start);
	if (size < 5 || start + size > b.length) throw new Error("invalid bson document size");
	const end = start + size;
	const doc: { [key: string]: BsonValue } = {};
	let pos = start + 4;
	while (pos < end - 1) {
		const type = b[pos++];
		const nameEnd = b.indexOf(0, pos);
		if (nameEnd < 0 || nameEnd >= end) throw new Error("invalid bson key");
		const key = b.toString("utf8", pos, nameEnd);
		pos = nameEnd + 1;
		const read = readValue(b, type, pos);
		doc[key] = read.value;
		pos = read.pos;
	}
	return { doc, end };
};

const readValue = (b: Buffer, type: number, pos: number): { value: BsonValue; pos: number } => {
	switch (type) {
		case 0x01:
			return { value: b.readDoubleLE(pos), pos: pos + 8 };
		case 0x02: {
			const len = b.readInt32LE(pos);
			return { value: b.toString("utf8", pos + 4, pos + 4 + len - 1), pos: pos + 4 + len };
		}
		case 0x03: {
			const r = readDoc(b, pos);
			return { value: r.doc, pos: r.end };
		}
		case 0x04: {
			const r = readDoc(b, pos);
			return { value: Object.values(r.doc), pos: r.end };
		}
		case 0x05: {
			const len = b.readInt32LE(pos);
			return {
				value: new Uint8Array(b.subarray(pos + 5, pos + 5 + len)),
				pos: pos + 5 + len,
			};
		}
		case 0x06:
			return { value: null, pos };
		case 0x07:
			return { value: new ObjectId(b.toString("hex", pos, pos + 12)), pos: pos + 12 };
		case 0x08:
			return { value: b[pos] === 1, pos: pos + 1 };
		case 0x09:
			return { value: new Date(Number(b.readBigInt64LE(pos))), pos: pos + 8 };
		case 0x0a:
			return { value: null, pos };
		case 0x0b: {
			const patEnd = b.indexOf(0, pos);
			const optEnd = b.indexOf(0, patEnd + 1);
			return {
				value: `/${b.toString("utf8", pos, patEnd)}/${b.toString("utf8", patEnd + 1, optEnd)}`,
				pos: optEnd + 1,
			};
		}
		case 0x0d: {
			const len = b.readInt32LE(pos);
			return { value: b.toString("utf8", pos + 4, pos + 4 + len - 1), pos: pos + 4 + len };
		}
		case 0x10:
			return { value: b.readInt32LE(pos), pos: pos + 4 };
		case 0x11:
			return { value: Number(b.readBigUInt64LE(pos)), pos: pos + 8 };
		case 0x12: {
			const v = b.readBigInt64LE(pos);
			return { value: Number.isSafeInteger(Number(v)) ? Number(v) : new Int64(v), pos: pos + 8 };
		}
		case 0x13:
			return { value: new Decimal128(new Uint8Array(b.subarray(pos, pos + 16))), pos: pos + 16 };
		case 0xff:
			return { value: "MinKey", pos };
		case 0x7f:
			return { value: "MaxKey", pos };
		default:
			throw new Error(`unsupported bson type 0x${type.toString(16)}`);
	}
};
