import { PacketReader } from "./mysql-wire";

export type TableMap = {
	id: number;
	schema: string;
	table: string;
	types: number[];
	meta: number[];
	nullable: boolean[];
};

export type ColumnInfo = { name: string; dataType: string; unsigned: boolean };

export type RowEvent = {
	op: "insert" | "update" | "delete";
	map: TableMap;
	rows: Array<Array<string | number | bigint | boolean | Date | null>>;
};

const dig2bytes = [0, 1, 1, 2, 2, 3, 3, 4, 4, 4];

export const parseTableMap = (body: Buffer): TableMap => {
	const r = new PacketReader(body);
	const id = r.u48();
	r.u16();
	const schemaLength = r.u8();
	const schema = r.bytes(schemaLength).toString("utf8");
	r.u8();
	const tableLength = r.u8();
	const table = r.bytes(tableLength).toString("utf8");
	r.u8();
	const count = r.lenenc() ?? 0;
	const types = [...r.bytes(count)];
	const metaLength = r.lenenc() ?? 0;
	const metaBytes = r.bytes(metaLength);
	const meta: number[] = [];
	let at = 0;
	for (const t of types) {
		if ([15, 253, 254, 246, 16].includes(t)) {
			meta.push(metaBytes[at] | (metaBytes[at + 1] << 8));
			at += 2;
		} else if ([4, 5, 252, 245, 255, 17, 18, 19].includes(t)) {
			meta.push(metaBytes[at]);
			at += 1;
		} else meta.push(0);
	}
	const bits = r.bytes(Math.ceil(count / 8));
	const nullable = types.map((_, i) => ((bits[i >> 3] >> (i & 7)) & 1) === 1);
	return { id, schema, table, types, meta, nullable };
};

const decimalOf = (r: PacketReader, precision: number, scale: number) => {
	const intg = precision - scale;
	const size = (d: number) => Math.floor(d / 9) * 4 + dig2bytes[d % 9];
	const total = size(intg) + size(scale);
	const raw = Buffer.from(r.bytes(total));
	const negative = (raw[0] & 0x80) === 0;
	raw[0] ^= 0x80;
	if (negative) for (let i = 0; i < raw.length; i++) raw[i] ^= 0xff;
	let at = 0;
	const group = (bytes: number) => {
		let v = 0;
		for (let i = 0; i < bytes; i++) v = v * 256 + raw[at++];
		return v;
	};
	let integer = intg % 9 > 0 ? String(group(dig2bytes[intg % 9])) : "";
	for (let i = 0; i < Math.floor(intg / 9); i++) integer += String(group(4)).padStart(9, "0");
	integer = integer.replace(/^0+(?=\d)/, "") || "0";
	let fraction = "";
	for (let i = 0; i < Math.floor(scale / 9); i++) fraction += String(group(4)).padStart(9, "0");
	if (scale % 9 > 0) fraction += String(group(dig2bytes[scale % 9])).padStart(scale % 9, "0");
	const text = `${negative ? "-" : ""}${integer}${scale > 0 ? `.${fraction}` : ""}`;
	return Number(text);
};

const fractionOf = (r: PacketReader, fsp: number) => {
	const bytes = Math.ceil(fsp / 2);
	if (bytes === 0) return 0;
	let v = 0;
	for (let i = 0; i < bytes; i++) v = v * 256 + r.u8();
	return (v * 1000) / 100 ** bytes;
};

const bigEndian = (r: PacketReader, n: number) => {
	let v = 0;
	for (let i = 0; i < n; i++) v = v * 256 + r.u8();
	return v;
};

const readValue = (
	r: PacketReader,
	type: number,
	meta: number,
	info: ColumnInfo | undefined,
): string | number | bigint | boolean | Date | null => {
	const textual = info ? /char|text|enum|set|json/.test(info.dataType) : true;
	const lengthPrefixed = (bytes: number) => {
		const n = bytes === 1 ? r.u8() : bytes === 2 ? r.u16() : bytes === 3 ? r.u24() : r.u32();
		const data = r.bytes(n);
		return textual ? data.toString("utf8") : Buffer.from(data).toString("hex");
	};
	switch (type) {
		case 1: {
			const v = r.u8();
			return info?.unsigned || v < 128 ? v : v - 256;
		}
		case 2: {
			const v = r.u16();
			return info?.unsigned || v < 32768 ? v : v - 65536;
		}
		case 9: {
			const v = r.u24();
			return info?.unsigned || v < 8388608 ? v : v - 16777216;
		}
		case 3: {
			const v = r.u32();
			return info?.unsigned || v < 2147483648 ? v : v - 4294967296;
		}
		case 8: {
			const v = r.u64();
			const value = info?.unsigned ? v : BigInt.asIntN(64, v);
			return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
		}
		case 4: {
			const v = r.buf.readFloatLE(r.at);
			r.at += 4;
			return v;
		}
		case 5: {
			const v = r.buf.readDoubleLE(r.at);
			r.at += 8;
			return v;
		}
		case 246:
			return decimalOf(r, meta & 0xff, meta >> 8);
		case 15:
		case 253:
			return lengthPrefixed(meta < 256 ? 1 : 2);
		case 254: {
			const byte0 = meta & 0xff;
			const byte1 = meta >> 8;
			let real = byte0;
			let length = byte1;
			if ((byte0 & 0x30) !== 0x30) {
				real = byte0 | 0x30;
				length = byte1 | (((byte0 & 0x30) ^ 0x30) << 4);
			}
			if (real === 247) return length === 1 ? r.u8() : r.u16();
			if (real === 248) {
				let v = 0n;
				for (let i = 0; i < length; i++) v |= BigInt(r.u8()) << BigInt(8 * i);
				return v.toString();
			}
			return lengthPrefixed(length < 256 ? 1 : 2);
		}
		case 252:
		case 245:
		case 255:
			return lengthPrefixed(meta);
		case 10: {
			const v = r.u24();
			return `${String(v >> 9).padStart(4, "0")}-${String((v >> 5) & 15).padStart(2, "0")}-${String(v & 31).padStart(2, "0")}`;
		}
		case 13:
			return r.u8() + 1900;
		case 17: {
			const seconds = bigEndian(r, 4);
			return new Date(seconds * 1000 + fractionOf(r, meta));
		}
		case 18: {
			const packed = bigEndian(r, 5) - 0x8000000000;
			const ym = Math.floor(packed / 2 ** 22) % 2 ** 17;
			const day = Math.floor(packed / 2 ** 17) % 32;
			const hour = Math.floor(packed / 2 ** 12) % 32;
			const minute = Math.floor(packed / 2 ** 6) % 64;
			const second = packed % 64;
			const ms = fractionOf(r, meta);
			return new Date(Date.UTC(Math.floor(ym / 13), (ym % 13) - 1, day, hour, minute, second, ms));
		}
		case 19: {
			const packed = bigEndian(r, 3) - 0x800000;
			const hours = (packed >> 12) & 0x3ff;
			const minutes = (packed >> 6) & 0x3f;
			const seconds = packed & 0x3f;
			fractionOf(r, meta);
			return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
		}
		case 16: {
			const bits = (meta >> 8) * 8 + (meta & 0xff);
			return Buffer.from(r.bytes(Math.ceil(bits / 8))).toString("hex");
		}
		default:
			throw new Error(`unsupported mysql binlog column type ${type}`);
	}
};

export const parseRows = (
	kind: "insert" | "update" | "delete",
	version: 1 | 2,
	body: Buffer,
	maps: Map<number, TableMap>,
	infoOf: (map: TableMap) => ColumnInfo[],
): RowEvent => {
	const r = new PacketReader(body);
	const id = r.u48();
	r.u16();
	if (version === 2) {
		const extra = r.u16();
		r.bytes(extra - 2);
	}
	const map = maps.get(id);
	if (!map) throw new Error("binlog rows event for an unknown table");
	const count = r.lenenc() ?? 0;
	const bitmapLength = Math.ceil(count / 8);
	const present = r.bytes(bitmapLength);
	const presentAfter = kind === "update" ? r.bytes(bitmapLength) : present;
	const infos = infoOf(map);
	const readImage = (bitmap: Buffer) => {
		const columns: number[] = [];
		for (let i = 0; i < count; i++) if ((bitmap[i >> 3] >> (i & 7)) & 1) columns.push(i);
		const nulls = r.bytes(Math.ceil(columns.length / 8));
		const out: RowEvent["rows"][number] = new Array(count).fill(null);
		columns.forEach((col, n) => {
			if ((nulls[n >> 3] >> (n & 7)) & 1) return;
			out[col] = readValue(r, map.types[col], map.meta[col], infos[col]);
		});
		return out;
	};
	const rows: RowEvent["rows"] = [];
	while (r.left > 0) {
		if (kind === "update") {
			readImage(present);
			rows.push(readImage(presentAfter));
		} else rows.push(readImage(present));
	}
	return { op: kind, map, rows };
};

export type Event = { type: number; timestamp: number; next: number; body: Buffer };

export const parseEvent = (packet: Buffer): Event => {
	const body = packet.subarray(1);
	return {
		timestamp: body.readUInt32LE(0),
		type: body[4],
		next: body.readUInt32LE(13),
		body: body.subarray(19),
	};
};
