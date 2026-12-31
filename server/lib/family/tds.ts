import { connect, type Socket } from "node:net";
import { publicAddress } from "../egress";

const PACKET = {
	batch: 0x01,
	reply: 0x04,
	login7: 0x10,
	prelogin: 0x12,
};

const TOKEN = {
	colmetadata: 0x81,
	error: 0xaa,
	info: 0xab,
	loginack: 0xad,
	order: 0xa9,
	returnstatus: 0x79,
	row: 0xd1,
	nbcrow: 0xd2,
	envchange: 0xe3,
	sspi: 0xed,
	featureack: 0xae,
	done: 0xfd,
	doneproc: 0xfe,
	doneinproc: 0xff,
};

const MAX_RESPONSE = 256 * 1024 * 1024;
const PACKET_SIZE = 4096;

export type TdsColumn = { name: string; type: number; nativeType: string };
export type TdsResult = { columns: TdsColumn[]; rows: Record<string, unknown>[] };

export type TdsOptions = {
	host: string;
	port: number;
	user: string;
	password: string;
	database?: string;
	appName?: string;
	timeoutMs?: number;
};

const ucs2 = (value: string) => Buffer.from(value, "utf16le");

const scramble = (password: string) => {
	const raw = ucs2(password);
	for (let i = 0; i < raw.length; i++) {
		const b = raw[i];
		raw[i] = (((b & 0x0f) << 4) | (b >> 4)) ^ 0xa5;
	}
	return raw;
};

const header = (type: number, last: boolean, length: number, id: number) =>
	Buffer.from([
		type,
		last ? 1 : 0,
		(length >> 8) & 0xff,
		length & 0xff,
		0,
		0,
		id & 0xff,
		0,
	]);

export const packetize = (type: number, payload: Buffer) => {
	const room = PACKET_SIZE - 8;
	const out: Buffer[] = [];
	let id = 1;
	for (let at = 0; at < payload.length || at === 0; at += room) {
		const chunk = payload.subarray(at, at + room);
		const last = at + room >= payload.length;
		out.push(header(type, last, chunk.length + 8, id++), chunk);
		if (last) break;
	}
	return Buffer.concat(out);
};

export const preloginPayload = () => {
	const options = [
		{ token: 0, data: Buffer.from([0, 0, 0, 0, 0, 0]) },
		{ token: 1, data: Buffer.from([2]) },
		{ token: 2, data: Buffer.from([0]) },
		{ token: 3, data: Buffer.alloc(4) },
		{ token: 4, data: Buffer.from([0]) },
	];
	const table = options.length * 5 + 1;
	const head = Buffer.alloc(table);
	let offset = table;
	options.forEach((o, i) => {
		head[i * 5] = o.token;
		head.writeUInt16BE(offset, i * 5 + 1);
		head.writeUInt16BE(o.data.length, i * 5 + 3);
		offset += o.data.length;
	});
	head[table - 1] = 0xff;
	return Buffer.concat([head, ...options.map((o) => o.data)]);
};

export const login7Payload = (options: TdsOptions) => {
	const strings = [
		ucs2("fossantir"),
		ucs2(options.user),
		scramble(options.password),
		ucs2(options.appName ?? "fossantir"),
		ucs2(options.host),
		Buffer.alloc(0),
		ucs2("fossantir"),
		Buffer.alloc(0),
		ucs2(options.database ?? ""),
	];
	const fixed = 94;
	const clientId = Buffer.alloc(6);
	const offsets: Array<[number, number]> = [];
	let at = fixed;
	for (const s of strings) {
		const chars = s.length / 2;
		offsets.push([at, chars]);
		at += s.length;
	}
	const buffer = Buffer.alloc(at);
	buffer.writeUInt32LE(at, 0);
	buffer.writeUInt32LE(0x74000004, 4);
	buffer.writeUInt32LE(PACKET_SIZE, 8);
	buffer.writeUInt32LE(7, 12);
	buffer.writeUInt32LE(process.pid, 16);
	buffer.writeUInt32LE(0, 20);
	buffer[24] = 0xe0;
	buffer[25] = 0x03;
	buffer[26] = 0;
	buffer[27] = 0;
	buffer.writeInt32LE(0, 28);
	buffer.writeUInt32LE(0x0409, 32);
	let cursor = 36;
	const put = (index: number) => {
		buffer.writeUInt16LE(offsets[index][0], cursor);
		buffer.writeUInt16LE(offsets[index][1], cursor + 2);
		cursor += 4;
	};
	put(0);
	put(1);
	put(2);
	put(3);
	put(4);
	buffer.writeUInt16LE(at, cursor);
	buffer.writeUInt16LE(0, cursor + 2);
	cursor += 4;
	put(6);
	put(7);
	put(8);
	clientId.copy(buffer, cursor);
	cursor += 6;
	buffer.writeUInt16LE(at, cursor);
	buffer.writeUInt16LE(0, cursor + 2);
	cursor += 4;
	buffer.writeUInt16LE(at, cursor);
	buffer.writeUInt16LE(0, cursor + 2);
	cursor += 4;
	buffer.writeUInt16LE(at, cursor);
	buffer.writeUInt16LE(0, cursor + 2);
	cursor += 4;
	buffer.writeUInt32LE(0, cursor);
	let write = fixed;
	for (const s of strings) {
		s.copy(buffer, write);
		write += s.length;
	}
	return buffer;
};

export const batchPayload = (sql: string) => {
	const headers = Buffer.alloc(22);
	headers.writeUInt32LE(22, 0);
	headers.writeUInt32LE(18, 4);
	headers.writeUInt16LE(2, 8);
	headers.writeUInt32LE(1, 18);
	return Buffer.concat([headers, ucs2(sql)]);
};

class Reader {
	at = 0;
	constructor(readonly buf: Buffer) {}
	get left() {
		return this.buf.length - this.at;
	}
	need(n: number) {
		if (this.left < n) throw new Error("tds response ended early");
	}
	u8() {
		this.need(1);
		return this.buf[this.at++];
	}
	u16() {
		this.need(2);
		const v = this.buf.readUInt16LE(this.at);
		this.at += 2;
		return v;
	}
	i16() {
		this.need(2);
		const v = this.buf.readInt16LE(this.at);
		this.at += 2;
		return v;
	}
	u32() {
		this.need(4);
		const v = this.buf.readUInt32LE(this.at);
		this.at += 4;
		return v;
	}
	i32() {
		this.need(4);
		const v = this.buf.readInt32LE(this.at);
		this.at += 4;
		return v;
	}
	bytes(n: number) {
		this.need(n);
		const v = this.buf.subarray(this.at, this.at + n);
		this.at += n;
		return v;
	}
	skip(n: number) {
		this.need(n);
		this.at += n;
	}
	bvarchar() {
		const n = this.u8();
		return this.bytes(n * 2).toString("utf16le");
	}
	usvarchar() {
		const n = this.u16();
		return this.bytes(n * 2).toString("utf16le");
	}
}

type Meta = {
	name: string;
	type: number;
	size: number;
	precision: number;
	scale: number;
	plp: boolean;
	nativeType: string;
};

const FIXED: Record<number, [number, string]> = {
	31: [0, "null"],
	48: [1, "tinyint"],
	50: [1, "bit"],
	52: [2, "smallint"],
	56: [4, "int"],
	58: [4, "smalldatetime"],
	59: [4, "real"],
	60: [8, "money"],
	61: [8, "datetime"],
	62: [8, "float"],
	122: [4, "smallmoney"],
	127: [8, "bigint"],
};

const BYTELEN: Record<number, string> = {
	38: "intn",
	104: "bitn",
	109: "floatn",
	110: "moneyn",
	111: "datetimen",
	36: "uniqueidentifier",
	106: "decimal",
	108: "numeric",
};

const STRINGISH: Record<number, string> = {
	175: "char",
	167: "varchar",
	239: "nchar",
	231: "nvarchar",
	173: "binary",
	165: "varbinary",
};

const readMeta = (r: Reader): Meta => {
	r.skip(4);
	r.skip(2);
	const type = r.u8();
	const meta: Meta = {
		name: "",
		type,
		size: 0,
		precision: 0,
		scale: 0,
		plp: false,
		nativeType: "",
	};
	const fixed = FIXED[type];
	if (fixed) {
		meta.size = fixed[0];
		meta.nativeType = fixed[1];
	} else if (BYTELEN[type]) {
		meta.size = r.u8();
		meta.nativeType = BYTELEN[type];
		if (type === 0x6a || type === 0x6c) {
			meta.precision = r.u8();
			meta.scale = r.u8();
		}
	} else if (STRINGISH[type]) {
		meta.size = r.u16();
		meta.nativeType = STRINGISH[type];
		if (type !== 0xad && type !== 0xa5) r.skip(5);
		meta.plp = meta.size === 0xffff;
	} else if (type === 0x28) meta.nativeType = "date";
	else if (type === 0x29 || type === 0x2a || type === 0x2b) {
		meta.scale = r.u8();
		meta.nativeType =
			type === 0x29 ? "time" : type === 0x2a ? "datetime2" : "datetimeoffset";
	} else if (type === 0xf1) {
		meta.nativeType = "xml";
		meta.plp = true;
		if (r.u8() === 1) {
			r.bvarchar();
			r.bvarchar();
			r.usvarchar();
		}
	} else
		throw new Error(
			`unsupported sql server column type 0x${type.toString(16)}`,
		);
	meta.name = r.bvarchar();
	return meta;
};

const plpBytes = (r: Reader): Buffer | null => {
	const total = r.bytes(8);
	if (total.readBigUInt64LE(0) === 0xffffffffffffffffn) return null;
	const chunks: Buffer[] = [];
	let size = 0;
	for (;;) {
		const n = r.u32();
		if (n === 0) break;
		size += n;
		if (size > MAX_RESPONSE) throw new Error("sql server value too large");
		chunks.push(Buffer.from(r.bytes(n)));
	}
	return Buffer.concat(chunks);
};

const iso = (ms: number) => new Date(ms);

const daysToMs = (days: number) => (days - 719162) * 86400000;

const timeMs = (bytes: Buffer, scale: number) => {
	let v = 0n;
	for (let i = bytes.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i]);
	return Number(v) / 10 ** scale * 1000;
};

const timeLength = (scale: number) => (scale <= 2 ? 3 : scale <= 4 ? 4 : 5);

const guid = (b: Buffer) => {
	const hex = (from: number, to: number, reverse: boolean) => {
		const slice = Buffer.from(b.subarray(from, to));
		return (reverse ? slice.reverse() : slice).toString("hex");
	};
	return `${hex(0, 4, true)}-${hex(4, 6, true)}-${hex(6, 8, true)}-${hex(8, 10, false)}-${hex(10, 16, false)}`.toUpperCase();
};

const decimal = (b: Buffer, scale: number) => {
	const negative = b[0] === 0;
	let v = 0n;
	for (let i = b.length - 1; i >= 1; i--) v = (v << 8n) | BigInt(b[i]);
	const text = v.toString().padStart(scale + 1, "0");
	const out = scale
		? `${text.slice(0, text.length - scale)}.${text.slice(text.length - scale)}`
		: text;
	return Number(`${negative ? "-" : ""}${out}`);
};

const bigint = (v: bigint) =>
	Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();

const intOfSize = (b: Buffer, size: number) => {
	if (size === 1) return b.readUInt8(0);
	if (size === 2) return b.readInt16LE(0);
	if (size === 4) return b.readInt32LE(0);
	return bigint(b.readBigInt64LE(0));
};

const decodeText = (b: Buffer, type: number) =>
	type === 0xef || type === 0xe7
		? b.toString("utf16le")
		: new TextDecoder("windows-1252").decode(b);

const readValue = (r: Reader, m: Meta, skipNull: boolean): unknown => {
	const fixed = FIXED[m.type];
	if (fixed) {
		const b = r.bytes(fixed[0]);
		switch (m.type) {
			case 0x1f:
				return null;
			case 0x30:
				return b.readUInt8(0);
			case 0x32:
				return b[0] === 1;
			case 0x34:
				return b.readInt16LE(0);
			case 0x38:
				return b.readInt32LE(0);
			case 0x7f:
				return bigint(b.readBigInt64LE(0));
			case 0x3b:
				return b.readFloatLE(0);
			case 0x3e:
				return b.readDoubleLE(0);
			case 0x7a:
				return b.readInt32LE(0) / 10000;
			case 0x3c:
				return (b.readInt32LE(0) * 4294967296 + b.readUInt32LE(4)) / 10000;
			case 0x3d:
				return iso(
					Date.UTC(1900, 0, 1) +
						b.readInt32LE(0) * 86400000 +
						Math.round((b.readUInt32LE(4) * 1000) / 300),
				);
			case 0x3a:
				return iso(
					Date.UTC(1900, 0, 1) +
						b.readUInt16LE(0) * 86400000 +
						b.readUInt16LE(2) * 60000,
				);
		}
		return null;
	}
	if (BYTELEN[m.type]) {
		const n = skipNull ? m.size : r.u8();
		if (n === 0) return null;
		const b = r.bytes(n);
		switch (m.type) {
			case 0x26:
				return intOfSize(b, n);
			case 0x68:
				return b[0] === 1;
			case 0x6d:
				return n === 4 ? b.readFloatLE(0) : b.readDoubleLE(0);
			case 0x6e:
				return n === 4
					? b.readInt32LE(0) / 10000
					: (b.readInt32LE(0) * 4294967296 + b.readUInt32LE(4)) / 10000;
			case 0x6f:
				return n === 4
					? iso(
							Date.UTC(1900, 0, 1) +
								b.readUInt16LE(0) * 86400000 +
								b.readUInt16LE(2) * 60000,
						)
					: iso(
							Date.UTC(1900, 0, 1) +
								b.readInt32LE(0) * 86400000 +
								Math.round((b.readUInt32LE(4) * 1000) / 300),
						);
			case 0x24:
				return guid(b);
			default:
				return decimal(b, m.scale);
		}
	}
	if (STRINGISH[m.type]) {
		const binary = m.type === 0xad || m.type === 0xa5;
		let b: Buffer | null;
		if (m.plp) b = plpBytes(r);
		else {
			const n = r.u16();
			b = n === 0xffff ? null : Buffer.from(r.bytes(n));
		}
		if (b === null) return null;
		return binary ? new Uint8Array(b) : decodeText(b, m.type);
	}
	if (m.type === 0xf1) {
		const b = plpBytes(r);
		return b === null ? null : b.toString("utf16le");
	}
	const n = r.u8();
	if (n === 0) return null;
	if (m.type === 0x28) return iso(daysToMs(r.bytes(n).readUIntLE(0, 3)))
		.toISOString()
		.slice(0, 10);
	if (m.type === 0x29) {
		const ms = timeMs(r.bytes(n), m.scale);
		return new Date(ms).toISOString().slice(11, 23);
	}
	const b = r.bytes(n);
	const tl = timeLength(m.scale);
	const ms =
		daysToMs(b.readUIntLE(tl, 3)) + timeMs(b.subarray(0, tl), m.scale);
	return iso(ms);
};

const readError = (r: Reader) => {
	const length = r.u16();
	const end = r.at + length;
	const number = r.u32();
	r.u8();
	r.u8();
	const message = r.usvarchar();
	r.at = end;
	return `${message} (sql server error ${number})`;
};

export const parseResponse = (payload: Buffer): TdsResult => {
	const r = new Reader(payload);
	let metas: Meta[] = [];
	let columns: TdsColumn[] = [];
	const rows: Record<string, unknown>[] = [];
	let seen = false;
	let failure: string | null = null;
	let loggedIn = false;
	while (r.left > 0) {
		const token = r.u8();
		switch (token) {
			case TOKEN.colmetadata: {
				const count = r.u16();
				if (count === 0xffff) break;
				const next: Meta[] = [];
				for (let i = 0; i < count; i++) next.push(readMeta(r));
				if (!seen) {
					metas = next;
					columns = next.map((m) => ({
						name: m.name,
						type: m.type,
						nativeType: m.nativeType,
					}));
					seen = true;
				} else metas = [];
				break;
			}
			case TOKEN.row:
			case TOKEN.nbcrow: {
				if (metas.length === 0) throw new Error("tds row without metadata");
				let nulls: Buffer | null = null;
				if (token === TOKEN.nbcrow) nulls = Buffer.from(r.bytes(Math.ceil(metas.length / 8)));
				const record: Record<string, unknown> = {};
				metas.forEach((m, i) => {
					const isNull = nulls ? ((nulls[i >> 3] >> (i & 7)) & 1) === 1 : false;
					record[m.name] = isNull ? null : readValue(r, m, false);
				});
				rows.push(record);
				break;
			}
			case TOKEN.error:
				failure = failure ?? readError(r);
				break;
			case TOKEN.info:
			case TOKEN.order:
			case TOKEN.envchange:
			case TOKEN.sspi: {
				const n = r.u16();
				r.skip(n);
				break;
			}
			case TOKEN.loginack: {
				const n = r.u16();
				r.skip(n);
				loggedIn = true;
				break;
			}
			case TOKEN.featureack:
				while (r.u8() !== 0xff) r.skip(r.u32());
				break;
			case TOKEN.returnstatus:
				r.skip(4);
				break;
			case TOKEN.done:
			case TOKEN.doneproc:
			case TOKEN.doneinproc:
				r.skip(12);
				break;
			default:
				throw new Error(`unsupported tds token 0x${token.toString(16)}`);
		}
	}
	if (failure) throw new Error(failure);
	if (!loggedIn && columns.length === 0 && rows.length === 0 && payload.length === 0)
		throw new Error("empty tds response");
	return { columns, rows };
};

export const loginSucceeded = (payload: Buffer) => {
	const r = new Reader(payload);
	let ack = false;
	while (r.left > 0) {
		const token = r.u8();
		if (token === TOKEN.error) {
			const message = readError(r);
			throw new Error(message);
		}
		if (token === TOKEN.loginack) ack = true;
		if (
			[
				TOKEN.info,
				TOKEN.envchange,
				TOKEN.loginack,
				TOKEN.sspi,
				TOKEN.order,
			].includes(token)
		)
			r.skip(r.u16());
		else if (token === TOKEN.featureack)
			while (r.u8() !== 0xff) r.skip(r.u32());
		else if (
			token === TOKEN.done ||
			token === TOKEN.doneproc ||
			token === TOKEN.doneinproc
		)
			r.skip(12);
		else break;
	}
	return ack;
};

export class TdsConnection {
	private socket: Socket | null = null;
	private buffer = Buffer.alloc(0);
	private waiter: (() => void) | null = null;
	private failure: Error | null = null;

	private constructor(private readonly options: TdsOptions) {}

	static async open(options: TdsOptions) {
		const conn = new TdsConnection(options);
		await conn.start();
		return conn;
	}

	private async start() {
		const timeout = this.options.timeoutMs ?? 15000;
		const address = await publicAddress(this.options.host);
		this.socket = await new Promise<Socket>((resolve, reject) => {
			const s = connect({ host: address, port: this.options.port });
			const timer = setTimeout(() => {
				s.destroy();
				reject(new Error("sql server connection timed out"));
			}, timeout);
			s.once("connect", () => {
				clearTimeout(timer);
				resolve(s);
			});
			s.once("error", (e) => {
				clearTimeout(timer);
				reject(e);
			});
		});
		this.socket.on("data", (chunk) => {
			this.buffer = Buffer.concat([this.buffer, chunk]);
			this.waiter?.();
		});
		this.socket.on("error", (e) => {
			this.failure = e;
			this.waiter?.();
		});
		this.socket.on("close", () => {
			this.failure = this.failure ?? new Error("sql server closed the connection");
			this.waiter?.();
		});
		const pre = await this.exchange(PACKET.prelogin, preloginPayload());
		const encryption = this.encryptionOf(pre);
		if (encryption === 1 || encryption === 3)
			throw new Error(
				"the sql server requires TLS, which this client does not support yet",
			);
		const login = await this.exchange(
			PACKET.login7,
			login7Payload(this.options),
		);
		if (!loginSucceeded(login)) throw new Error("sql server login failed");
	}

	private encryptionOf(payload: Buffer) {
		let at = 0;
		while (at < payload.length && payload[at] !== 0xff) {
			const token = payload[at];
			const offset = payload.readUInt16BE(at + 1);
			if (token === 1) return payload[offset];
			at += 5;
		}
		return 2;
	}

	private async take(n: number) {
		const timeout = this.options.timeoutMs ?? 15000;
		const deadline = Date.now() + Math.max(timeout, 60000);
		while (this.buffer.length < n) {
			if (this.failure) throw this.failure;
			if (Date.now() > deadline) throw new Error("sql server timed out");
			await new Promise<void>((resolve) => {
				this.waiter = resolve;
				setTimeout(resolve, 1000);
			});
		}
		const out = this.buffer.subarray(0, n);
		this.buffer = this.buffer.subarray(n);
		return out;
	}

	private async exchange(type: number, payload: Buffer) {
		this.socket?.write(packetize(type, payload));
		const parts: Buffer[] = [];
		let size = 0;
		for (;;) {
			const head = await this.take(8);
			const length = head.readUInt16BE(2);
			const body = await this.take(length - 8);
			parts.push(Buffer.from(body));
			size += body.length;
			if (size > MAX_RESPONSE) throw new Error("sql server response too large");
			if (head[1] & 1) break;
		}
		return Buffer.concat(parts);
	}

	async query(sql: string): Promise<TdsResult> {
		return parseResponse(await this.exchange(PACKET.batch, batchPayload(sql)));
	}

	close() {
		this.socket?.destroy();
		this.socket = null;
	}
}
