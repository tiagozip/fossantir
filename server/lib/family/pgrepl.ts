import { createHash, randomBytes } from "node:crypto";
import net, { type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { scramSha256 } from "./mongo";
import { publicAddress } from "../egress";

export type PgReplOptions = {
	host: string;
	port: number;
	user: string;
	password: string;
	database: string;
	ssl?: boolean;
	verify?: boolean;
	timeoutMs?: number;
};

export type Column = { name: string; typeOid: number; key: boolean };
export type Relation = { id: number; schema: string; name: string; columns: Column[] };
export type Tuple = Array<string | null | undefined>;

export type Change =
	| { op: "begin"; lsn: bigint; ts: Date; xid: number }
	| { op: "commit"; lsn: bigint; end: bigint; ts: Date }
	| { op: "insert"; relation: Relation; row: Tuple }
	| { op: "update"; relation: Relation; row: Tuple; old?: Tuple }
	| { op: "delete"; relation: Relation; old: Tuple }
	| { op: "truncate"; relations: Relation[] };

const EPOCH = Date.UTC(2000, 0, 1);

export const formatLsn = (lsn: bigint) =>
	`${(lsn >> 32n).toString(16).toUpperCase()}/${(lsn & 0xffffffffn).toString(16).toUpperCase()}`;

export const parseLsn = (text: string) => {
	const [hi, lo] = text.split("/");
	return (BigInt(`0x${hi}`) << 32n) | BigInt(`0x${lo}`);
};

class Cursor {
	at = 0;
	constructor(readonly buf: Buffer) {}
	u8() {
		return this.buf[this.at++];
	}
	i16() {
		const v = this.buf.readInt16BE(this.at);
		this.at += 2;
		return v;
	}
	i32() {
		const v = this.buf.readInt32BE(this.at);
		this.at += 4;
		return v;
	}
	u32() {
		const v = this.buf.readUInt32BE(this.at);
		this.at += 4;
		return v;
	}
	i64() {
		const v = this.buf.readBigInt64BE(this.at);
		this.at += 8;
		return v;
	}
	cstring() {
		const end = this.buf.indexOf(0, this.at);
		const v = this.buf.toString("utf8", this.at, end);
		this.at = end + 1;
		return v;
	}
	bytes(n: number) {
		const v = this.buf.subarray(this.at, this.at + n);
		this.at += n;
		return v;
	}
}

const tupleOf = (c: Cursor): Tuple => {
	const count = c.i16();
	const out: Tuple = [];
	for (let i = 0; i < count; i++) {
		const kind = String.fromCharCode(c.u8());
		if (kind === "n") out.push(null);
		else if (kind === "u") out.push(undefined);
		else if (kind === "t" || kind === "b") {
			const length = c.i32();
			out.push(c.bytes(length).toString("utf8"));
		} else throw new Error(`unknown pgoutput tuple kind ${kind}`);
	}
	return out;
};

export class PgReplication {
	private buffer = Buffer.alloc(0);
	private wake?: () => void;
	private failure: Error | null = null;
	private socket!: Socket;
	private relations = new Map<number, Relation>();
	private timeoutMs = 15000;

	static async open(options: PgReplOptions) {
		const conn = new PgReplication();
		conn.timeoutMs = options.timeoutMs ?? 15000;
		await conn.start(options);
		return conn;
	}

	private attach(socket: Socket) {
		this.socket = socket;
		socket.on("data", (chunk) => {
			this.buffer = Buffer.concat([this.buffer, chunk]);
			this.wake?.();
		});
		const stop = (e?: Error) => {
			this.failure = this.failure ?? e ?? new Error("postgres closed the connection");
			this.wake?.();
		};
		socket.on("error", stop);
		socket.on("close", () => stop());
	}

	private async start(options: PgReplOptions) {
		const address = await publicAddress(options.host);
		const raw = await new Promise<Socket>((resolve, reject) => {
			const s = net.connect({ host: address, port: options.port });
			const timer = setTimeout(() => {
				s.destroy();
				reject(new Error("postgres connection timed out"));
			}, this.timeoutMs);
			s.once("connect", () => {
				clearTimeout(timer);
				resolve(s);
			});
			s.once("error", reject);
		});
		if (options.ssl) {
			const ssl = Buffer.alloc(8);
			ssl.writeInt32BE(8, 0);
			ssl.writeInt32BE(80877103, 4);
			raw.write(ssl);
			const answer = await new Promise<Buffer>((resolve) => raw.once("data", resolve));
			if (answer[0] !== 0x53) throw new Error("the postgres server does not support TLS");
			const secured = await new Promise<Socket>((resolve, reject) => {
				const s = tlsConnect({
					socket: raw,
					servername: net.isIP(options.host) ? undefined : options.host,
					rejectUnauthorized: options.verify !== false,
				});
				s.once("secureConnect", () => resolve(s));
				s.once("error", reject);
			});
			this.attach(secured);
		} else this.attach(raw);
		const params = [
			"user",
			options.user,
			"database",
			options.database,
			"replication",
			"database",
			"application_name",
			"fossantir",
		];
		const body = Buffer.from(`${params.join("\0")}\0\0`);
		const startup = Buffer.alloc(8 + body.length);
		startup.writeInt32BE(startup.length, 0);
		startup.writeInt32BE(196608, 4);
		body.copy(startup, 8);
		this.socket.write(startup);
		await this.authenticate(options);
	}

	private async take(n: number) {
		const deadline = Date.now() + this.timeoutMs;
		while (this.buffer.length < n) {
			if (this.failure) throw this.failure;
			if (Date.now() > deadline) throw new Error("postgres timed out");
			await new Promise<void>((resolve) => {
				this.wake = resolve;
				setTimeout(resolve, 250);
			});
		}
		const out = this.buffer.subarray(0, n);
		this.buffer = this.buffer.subarray(n);
		return out;
	}

	private async message(waitMs = this.timeoutMs): Promise<{ type: string; body: Buffer } | null> {
		const deadline = Date.now() + waitMs;
		while (this.buffer.length < 5) {
			if (this.failure) throw this.failure;
			if (Date.now() > deadline) return null;
			await new Promise<void>((resolve) => {
				this.wake = resolve;
				setTimeout(resolve, 100);
			});
		}
		const length = this.buffer.readInt32BE(1);
		const head = await this.take(5);
		const body = Buffer.from(await this.take(length - 4));
		return { type: String.fromCharCode(head[0]), body };
	}

	private send(type: string, body: Buffer) {
		const out = Buffer.alloc(5 + body.length);
		out[0] = type.charCodeAt(0);
		out.writeInt32BE(4 + body.length, 1);
		body.copy(out, 5);
		this.socket.write(out);
	}

	private errorOf(body: Buffer) {
		let message = "postgres error";
		let code = "";
		let at = 0;
		while (at < body.length && body[at] !== 0) {
			const field = String.fromCharCode(body[at]);
			const end = body.indexOf(0, at + 1);
			const value = body.toString("utf8", at + 1, end);
			if (field === "M") message = value;
			if (field === "C") code = value;
			at = end + 1;
		}
		return new Error(code ? `${message} (${code})` : message);
	}

	private async authenticate(options: PgReplOptions) {
		let nonce = "";
		for (;;) {
			const msg = await this.message();
			if (!msg) throw new Error("postgres did not answer");
			if (msg.type === "E") throw this.errorOf(msg.body);
			if (msg.type === "Z") return;
			if (msg.type !== "R") continue;
			const kind = msg.body.readInt32BE(0);
			if (kind === 0) continue;
			if (kind === 3) this.send("p", Buffer.from(`${options.password}\0`));
			else if (kind === 5) {
				const md5 = (v: string | Buffer) => createHash("md5").update(v).digest("hex");
				const inner = md5(options.password + options.user);
				const salted = `md5${md5(Buffer.concat([Buffer.from(inner), msg.body.subarray(4, 8)]))}`;
				this.send("p", Buffer.from(`${salted}\0`));
			} else if (kind === 10) {
				if (!msg.body.toString().includes("SCRAM-SHA-256"))
					throw new Error("postgres offered no supported sasl mechanism");
				nonce = randomBytes(18).toString("base64");
				const first = Buffer.from(`n,,n=,r=${nonce}`);
				const mech = Buffer.from("SCRAM-SHA-256\0");
				const len = Buffer.alloc(4);
				len.writeInt32BE(first.length, 0);
				this.send("p", Buffer.concat([mech, len, first]));
			} else if (kind === 11) {
				const serverFirst = msg.body.subarray(4).toString();
				const { clientFinal, serverSignature } = scramSha256({
					username: "",
					password: options.password,
					clientNonce: nonce,
					serverFirst,
				});
				this.expected = serverSignature;
				this.send("p", Buffer.from(clientFinal));
			} else if (kind === 12) {
				const got = msg.body.subarray(4).toString();
				if (got !== `v=${this.expected}`) throw new Error("postgres server signature mismatch");
			} else throw new Error(`unsupported postgres authentication method ${kind}`);
		}
	}

	private expected = "";

	async simple(sql: string): Promise<Array<Record<string, string | null>>> {
		this.send("Q", Buffer.from(`${sql}\0`));
		let names: string[] = [];
		const rows: Array<Record<string, string | null>> = [];
		let failure: Error | null = null;
		for (;;) {
			const msg = await this.message();
			if (!msg) throw new Error("postgres did not answer");
			if (msg.type === "E") failure = this.errorOf(msg.body);
			else if (msg.type === "T") {
				const c = new Cursor(msg.body);
				const count = c.i16();
				names = [];
				for (let i = 0; i < count; i++) {
					names.push(c.cstring());
					c.bytes(18);
				}
			} else if (msg.type === "D") {
				const c = new Cursor(msg.body);
				const count = c.i16();
				const row: Record<string, string | null> = {};
				for (let i = 0; i < count; i++) {
					const len = c.i32();
					row[names[i]] = len < 0 ? null : c.bytes(len).toString("utf8");
				}
				rows.push(row);
			} else if (msg.type === "Z") break;
		}
		if (failure) throw failure;
		return rows;
	}

	async startStream(slot: string, publication: string, from: bigint) {
		const quoted = `"${slot.replace(/"/g, '""')}"`;
		this.send(
			"Q",
			Buffer.from(
				`START_REPLICATION SLOT ${quoted} LOGICAL ${formatLsn(from)} (proto_version '1', publication_names '${publication.replace(/'/g, "''").replace(/"/g, '""')}')\0`,
			),
		);
		for (;;) {
			const msg = await this.message();
			if (!msg) throw new Error("postgres did not answer");
			if (msg.type === "E") throw this.errorOf(msg.body);
			if (msg.type === "W") return;
		}
	}

	status(lsn: bigint, reply = false) {
		const body = Buffer.alloc(34);
		body[0] = "r".charCodeAt(0);
		body.writeBigInt64BE(lsn, 1);
		body.writeBigInt64BE(lsn, 9);
		body.writeBigInt64BE(lsn, 17);
		body.writeBigInt64BE(BigInt((Date.now() - EPOCH) * 1000), 25);
		body[33] = reply ? 1 : 0;
		this.send("d", body);
	}

	async next(waitMs: number): Promise<Change | "idle" | "end"> {
		for (;;) {
			const msg = await this.message(waitMs);
			if (!msg) return "idle";
			if (msg.type === "E") throw this.errorOf(msg.body);
			if (msg.type === "c" || msg.type === "C") return "end";
			if (msg.type !== "d") continue;
			const kind = String.fromCharCode(msg.body[0]);
			if (kind === "k") {
				const c = new Cursor(msg.body.subarray(1));
				const walEnd = c.i64();
				c.i64();
				if (c.u8() === 1) this.status(walEnd);
				continue;
			}
			if (kind !== "w") continue;
			const change = this.decode(msg.body.subarray(25));
			if (change) return change;
		}
	}

	private decode(payload: Buffer): Change | null {
		const c = new Cursor(payload);
		const type = String.fromCharCode(c.u8());
		if (type === "B") {
			const lsn = c.i64();
			const ts = new Date(EPOCH + Number(c.i64() / 1000n));
			return { op: "begin", lsn, ts, xid: c.u32() };
		}
		if (type === "C") {
			c.u8();
			const lsn = c.i64();
			const end = c.i64();
			return { op: "commit", lsn, end, ts: new Date(EPOCH + Number(c.i64() / 1000n)) };
		}
		if (type === "R") {
			const id = c.u32();
			const schema = c.cstring();
			const name = c.cstring();
			c.u8();
			const count = c.i16();
			const columns: Column[] = [];
			for (let i = 0; i < count; i++) {
				const flags = c.u8();
				const colName = c.cstring();
				const typeOid = c.u32();
				c.i32();
				columns.push({ name: colName, typeOid, key: (flags & 1) === 1 });
			}
			this.relations.set(id, { id, schema, name, columns });
			return null;
		}
		const relationOf = (id: number) => {
			const relation = this.relations.get(id);
			if (!relation) throw new Error("pgoutput change for an unknown relation");
			return relation;
		};
		if (type === "I") {
			const relation = relationOf(c.u32());
			c.u8();
			return { op: "insert", relation, row: tupleOf(c) };
		}
		if (type === "U") {
			const relation = relationOf(c.u32());
			let old: Tuple | undefined;
			let marker = String.fromCharCode(c.u8());
			if (marker === "K" || marker === "O") {
				old = tupleOf(c);
				marker = String.fromCharCode(c.u8());
			}
			return { op: "update", relation, row: tupleOf(c), old };
		}
		if (type === "D") {
			const relation = relationOf(c.u32());
			c.u8();
			return { op: "delete", relation, old: tupleOf(c) };
		}
		if (type === "T") {
			const count = c.i32();
			c.u8();
			const relations: Relation[] = [];
			for (let i = 0; i < count; i++) relations.push(relationOf(c.u32()));
			return { op: "truncate", relations };
		}
		return null;
	}

	close() {
		try {
			this.send("X", Buffer.alloc(0));
			this.socket.destroy();
		} catch {}
	}
}
