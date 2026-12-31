import net, { type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { publicAddress } from "../egress";

export type CqlOptions = {
	host: string;
	port: number;
	username?: string;
	password?: string;
	keyspace?: string;
	tls?: boolean;
	verify?: boolean;
	timeoutMs?: number;
};

type CqlType =
	| { id: number }
	| { id: 0x20 | 0x22; item: CqlType }
	| { id: 0x21; key: CqlType; item: CqlType }
	| { id: 0x30; fields: Array<[string, CqlType]> }
	| { id: 0x31; items: CqlType[] };

export type CqlColumn = { name: string; type: CqlType; label: string };

const LABELS: Record<number, string> = {
	1: "ascii",
	2: "bigint",
	3: "blob",
	4: "boolean",
	5: "counter",
	6: "decimal",
	7: "double",
	8: "float",
	9: "int",
	11: "timestamp",
	12: "uuid",
	13: "text",
	14: "varint",
	15: "timeuuid",
	16: "inet",
	17: "date",
	18: "time",
	19: "smallint",
	20: "tinyint",
	32: "list",
	33: "map",
	34: "set",
	48: "udt",
	49: "tuple",
};

class Reader {
	at = 0;
	constructor(readonly buf: Buffer) {}
	u8() {
		return this.buf[this.at++];
	}
	u16() {
		const v = this.buf.readUInt16BE(this.at);
		this.at += 2;
		return v;
	}
	i32() {
		const v = this.buf.readInt32BE(this.at);
		this.at += 4;
		return v;
	}
	string() {
		const n = this.u16();
		const v = this.buf.toString("utf8", this.at, this.at + n);
		this.at += n;
		return v;
	}
	bytes(): Buffer | null {
		const n = this.i32();
		if (n < 0) return null;
		const v = this.buf.subarray(this.at, this.at + n);
		this.at += n;
		return v;
	}
	raw(n: number) {
		const v = this.buf.subarray(this.at, this.at + n);
		this.at += n;
		return v;
	}
}

const typeOf = (r: Reader): CqlType => {
	const id = r.u16();
	if (id === 0x0000) {
		r.string();
		return { id: 0x0d };
	}
	if (id === 0x20 || id === 0x22) return { id, item: typeOf(r) };
	if (id === 0x21) return { id, key: typeOf(r), item: typeOf(r) };
	if (id === 0x30) {
		r.string();
		r.string();
		const n = r.u16();
		const fields: Array<[string, CqlType]> = [];
		for (let i = 0; i < n; i++) fields.push([r.string(), typeOf(r)]);
		return { id, fields };
	}
	if (id === 0x31) {
		const n = r.u16();
		const items: CqlType[] = [];
		for (let i = 0; i < n; i++) items.push(typeOf(r));
		return { id, items };
	}
	return { id };
};

const labelOf = (t: CqlType): string => {
	const base = LABELS[t.id] ?? "unknown";
	if ("item" in t && "key" in t) return `map<${labelOf(t.key)},${labelOf(t.item)}>`;
	if ("item" in t) return `${base}<${labelOf(t.item)}>`;
	return base;
};

const varint = (b: Buffer) => {
	if (b.length === 0) return 0n;
	let v = 0n;
	for (const byte of b) v = (v << 8n) | BigInt(byte);
	if (b[0] & 0x80) v -= 1n << BigInt(8 * b.length);
	return v;
};

const hex = (b: Buffer) => b.toString("hex");

const uuid = (b: Buffer) => {
	const h = hex(b);
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

const safe = (v: bigint) => (Number.isSafeInteger(Number(v)) ? Number(v) : v.toString());

export const decodeValue = (t: CqlType, b: Buffer | null): unknown => {
	if (b === null) return null;
	switch (t.id) {
		case 0x01:
		case 0x0d:
			return b.toString("utf8");
		case 0x02:
		case 0x05:
			return safe(b.readBigInt64BE(0));
		case 0x03:
			return hex(b);
		case 0x04:
			return b[0] !== 0;
		case 0x06: {
			const scale = b.readInt32BE(0);
			const unscaled = varint(b.subarray(4));
			return Number(unscaled) / 10 ** scale;
		}
		case 0x07:
			return b.readDoubleBE(0);
		case 0x08:
			return b.readFloatBE(0);
		case 0x09:
			return b.readInt32BE(0);
		case 0x0b:
			return new Date(Number(b.readBigInt64BE(0)));
		case 0x0c:
		case 0x0f:
			return uuid(b);
		case 0x0e:
			return safe(varint(b));
		case 0x10:
			return b.length === 4
				? [...b].join(".")
				: Array.from({ length: 8 }, (_, i) => b.readUInt16BE(i * 2).toString(16)).join(":");
		case 0x11: {
			const days = b.readUInt32BE(0) - 2 ** 31;
			return new Date(days * 86400000).toISOString().slice(0, 10);
		}
		case 0x12: {
			const nanos = b.readBigInt64BE(0);
			const ms = Number(nanos / 1000000n);
			return new Date(ms).toISOString().slice(11, 23);
		}
		case 0x13:
			return b.readInt16BE(0);
		case 0x14:
			return b.readInt8(0);
		case 0x20:
		case 0x22: {
			const r = new Reader(b);
			const n = r.i32();
			const out: unknown[] = [];
			for (let i = 0; i < n; i++) out.push(decodeValue((t as { item: CqlType }).item, r.bytes()));
			return JSON.stringify(out);
		}
		case 0x21: {
			const r = new Reader(b);
			const n = r.i32();
			const map = t as { key: CqlType; item: CqlType };
			const out: Record<string, unknown> = {};
			for (let i = 0; i < n; i++) {
				const key = decodeValue(map.key, r.bytes());
				out[String(key)] = decodeValue(map.item, r.bytes());
			}
			return JSON.stringify(out);
		}
		case 0x30: {
			const r = new Reader(b);
			const out: Record<string, unknown> = {};
			for (const [name, type] of (t as { fields: Array<[string, CqlType]> }).fields) {
				if (r.at >= b.length) break;
				out[name] = decodeValue(type, r.bytes());
			}
			return JSON.stringify(out);
		}
		case 0x31: {
			const r = new Reader(b);
			return JSON.stringify(
				(t as { items: CqlType[] }).items.map((item) => decodeValue(item, r.bytes())),
			);
		}
		default:
			return hex(b);
	}
};

const writeString = (s: string) => {
	const b = Buffer.from(s, "utf8");
	const out = Buffer.alloc(2 + b.length);
	out.writeUInt16BE(b.length);
	b.copy(out, 2);
	return out;
};

export class CqlConnection {
	private socket!: Socket;
	private buffer = Buffer.alloc(0);
	private wake?: () => void;
	private failure: Error | null = null;
	private timeoutMs = 15000;

	static async open(options: CqlOptions) {
		const conn = new CqlConnection();
		conn.timeoutMs = options.timeoutMs ?? 15000;
		await conn.start(options);
		return conn;
	}

	private async start(options: CqlOptions) {
		const address = await publicAddress(options.host);
		this.socket = await new Promise<Socket>((resolve, reject) => {
			const s = options.tls
				? tlsConnect({
						host: address,
						port: options.port,
						servername: net.isIP(options.host) ? undefined : options.host,
						rejectUnauthorized: options.verify !== false,
					})
				: net.connect({ host: address, port: options.port });
			const timer = setTimeout(() => {
				s.destroy();
				reject(new Error("cassandra connection timed out"));
			}, this.timeoutMs);
			s.once(options.tls ? "secureConnect" : "connect", () => {
				clearTimeout(timer);
				resolve(s);
			});
			s.once("error", (e) => {
				clearTimeout(timer);
				reject(e);
			});
		});
		this.socket.on("data", (c) => {
			this.buffer = Buffer.concat([this.buffer, c]);
			this.wake?.();
		});
		const stop = (e?: Error) => {
			this.failure = this.failure ?? e ?? new Error("cassandra closed the connection");
			this.wake?.();
		};
		this.socket.on("error", stop);
		this.socket.on("close", () => stop());
		const startup = Buffer.concat([
			Buffer.from([0, 1]),
			writeString("CQL_VERSION"),
			writeString("3.0.0"),
		]);
		let reply = await this.request(0x01, startup);
		if (reply.opcode === 0x03) {
			if (!options.username) throw new Error("cassandra requires a username and password");
			const token = Buffer.from(`\0${options.username}\0${options.password ?? ""}`);
			const body = Buffer.alloc(4 + token.length);
			body.writeInt32BE(token.length);
			token.copy(body, 4);
			reply = await this.request(0x0f, body);
			if (reply.opcode === 0x00) throw this.errorOf(reply.body);
			if (reply.opcode !== 0x10) throw new Error("cassandra authentication did not finish");
		} else if (reply.opcode === 0x00) throw this.errorOf(reply.body);
		if (options.keyspace) await this.query(`USE "${options.keyspace.replace(/"/g, '""')}"`);
	}

	private async take(n: number) {
		const deadline = Date.now() + this.timeoutMs * 4;
		while (this.buffer.length < n) {
			if (this.failure) throw this.failure;
			if (Date.now() > deadline) throw new Error("cassandra timed out");
			await new Promise<void>((resolve) => {
				this.wake = resolve;
				setTimeout(resolve, 200);
			});
		}
		const out = this.buffer.subarray(0, n);
		this.buffer = this.buffer.subarray(n);
		return out;
	}

	private errorOf(body: Buffer) {
		const r = new Reader(body);
		const code = r.i32();
		return new Error(`cassandra error ${code.toString(16)}: ${r.string()}`);
	}

	private async request(opcode: number, body: Buffer) {
		const head = Buffer.alloc(9);
		head[0] = 0x04;
		head.writeUInt16BE(1, 2);
		head[4] = opcode;
		head.writeInt32BE(body.length, 5);
		this.socket.write(Buffer.concat([head, body]));
		for (;;) {
			const h = await this.take(9);
			const length = h.readInt32BE(5);
			if (length > 256 * 1024 * 1024) throw new Error("cassandra frame too large");
			const frameBody = Buffer.from(await this.take(length));
			if (h[4] === 0x0c) continue;
			return { opcode: h[4], body: frameBody };
		}
	}

	async query(
		cql: string,
		pageSize = 1000,
		pagingState: Buffer | null = null,
	): Promise<{ columns: CqlColumn[]; rows: Array<Array<Buffer | null>>; next: Buffer | null }> {
		const text = Buffer.from(cql, "utf8");
		const parts: Buffer[] = [];
		const head = Buffer.alloc(4);
		head.writeInt32BE(text.length);
		parts.push(head, text, Buffer.from([0x00, 0x0a]));
		const flags = 0x04 | (pagingState ? 0x08 : 0);
		parts.push(Buffer.from([flags]));
		const size = Buffer.alloc(4);
		size.writeInt32BE(pageSize);
		parts.push(size);
		if (pagingState) {
			const len = Buffer.alloc(4);
			len.writeInt32BE(pagingState.length);
			parts.push(len, pagingState);
		}
		const reply = await this.request(0x07, Buffer.concat(parts));
		if (reply.opcode === 0x00) throw this.errorOf(reply.body);
		if (reply.opcode !== 0x08) throw new Error("unexpected cassandra reply");
		const r = new Reader(reply.body);
		const kind = r.i32();
		if (kind !== 2) return { columns: [], rows: [], next: null };
		const flagsInt = r.i32();
		const count = r.i32();
		const next = flagsInt & 0x02 ? r.bytes() : null;
		if (flagsInt & 0x01) {
			r.string();
			r.string();
		}
		const columns: CqlColumn[] = [];
		for (let i = 0; i < count; i++) {
			if (!(flagsInt & 0x01)) {
				r.string();
				r.string();
			}
			const name = r.string();
			const type = typeOf(r);
			columns.push({ name, type, label: labelOf(type) });
		}
		const rowCount = r.i32();
		const rows: Array<Array<Buffer | null>> = [];
		for (let i = 0; i < rowCount; i++) {
			const row: Array<Buffer | null> = [];
			for (let c = 0; c < count; c++) row.push(r.bytes());
			rows.push(row);
		}
		return { columns, rows, next };
	}

	close() {
		this.socket?.destroy();
	}
}
