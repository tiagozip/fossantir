import { createHash, publicEncrypt, constants } from "node:crypto";
import net, { type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { publicAddress } from "../egress";

export type MysqlOptions = {
	host: string;
	port: number;
	user: string;
	password: string;
	database?: string;
	ssl?: boolean;
	verify?: boolean;
	timeoutMs?: number;
};

const sha1 = (...parts: Array<Buffer | string>) => {
	const h = createHash("sha1");
	for (const p of parts) h.update(p);
	return h.digest();
};

const sha256 = (...parts: Array<Buffer | string>) => {
	const h = createHash("sha256");
	for (const p of parts) h.update(p);
	return h.digest();
};

const xor = (a: Buffer, b: Buffer) => Buffer.from(a.map((v, i) => v ^ b[i % b.length]));

export const nativeScramble = (password: string, salt: Buffer) =>
	password === ""
		? Buffer.alloc(0)
		: xor(sha1(password), sha1(salt, sha1(sha1(password))));

export const cachingScramble = (password: string, salt: Buffer) =>
	password === ""
		? Buffer.alloc(0)
		: xor(sha256(password), sha256(sha256(sha256(password)), salt));

export class PacketReader {
	at = 0;
	constructor(readonly buf: Buffer) {}
	u8() {
		return this.buf[this.at++];
	}
	u16() {
		const v = this.buf.readUInt16LE(this.at);
		this.at += 2;
		return v;
	}
	u24() {
		const v = this.buf.readUIntLE(this.at, 3);
		this.at += 3;
		return v;
	}
	u32() {
		const v = this.buf.readUInt32LE(this.at);
		this.at += 4;
		return v;
	}
	u48() {
		const v = this.buf.readUIntLE(this.at, 6);
		this.at += 6;
		return v;
	}
	u64() {
		const v = this.buf.readBigUInt64LE(this.at);
		this.at += 8;
		return v;
	}
	bytes(n: number) {
		const v = this.buf.subarray(this.at, this.at + n);
		this.at += n;
		return v;
	}
	cstring() {
		const end = this.buf.indexOf(0, this.at);
		const v = this.buf.toString("utf8", this.at, end < 0 ? this.buf.length : end);
		this.at = end < 0 ? this.buf.length : end + 1;
		return v;
	}
	lenenc(): number | null {
		const first = this.u8();
		if (first < 0xfb) return first;
		if (first === 0xfb) return null;
		if (first === 0xfc) return this.u16();
		if (first === 0xfd) return this.u24();
		return Number(this.u64());
	}
	lenencBytes() {
		const n = this.lenenc();
		return n === null ? null : this.bytes(n);
	}
	get left() {
		return this.buf.length - this.at;
	}
}

export type Row = Array<string | null>;

export class MysqlConnection {
	private socket!: Socket;
	private buffer = Buffer.alloc(0);
	private wake?: () => void;
	private failure: Error | null = null;
	private seq = 0;
	private timeoutMs = 15000;
	private salt = Buffer.alloc(0);
	serverVersion = "";
	isMaria = false;

	static async open(options: MysqlOptions) {
		const conn = new MysqlConnection();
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
			this.failure = this.failure ?? e ?? new Error("mysql closed the connection");
			this.wake?.();
		};
		socket.on("error", stop);
		socket.on("close", () => stop());
	}

	private async take(n: number, waitMs: number) {
		const deadline = Date.now() + waitMs;
		while (this.buffer.length < n) {
			if (this.failure) throw this.failure;
			if (Date.now() > deadline) throw new Error("mysql timed out");
			await new Promise<void>((resolve) => {
				this.wake = resolve;
				setTimeout(resolve, 200);
			});
		}
		const out = this.buffer.subarray(0, n);
		this.buffer = this.buffer.subarray(n);
		return out;
	}

	async packet(waitMs = this.timeoutMs): Promise<Buffer> {
		const parts: Buffer[] = [];
		for (;;) {
			const head = await this.take(4, waitMs);
			const length = head.readUIntLE(0, 3);
			this.seq = (head[3] + 1) & 0xff;
			parts.push(Buffer.from(await this.take(length, waitMs)));
			if (length < 0xffffff) break;
		}
		return Buffer.concat(parts);
	}

	private write(payload: Buffer) {
		const head = Buffer.alloc(4);
		head.writeUIntLE(payload.length, 0, 3);
		head[3] = this.seq;
		this.seq = (this.seq + 1) & 0xff;
		this.socket.write(Buffer.concat([head, payload]));
	}

	private errorOf(p: Buffer) {
		const r = new PacketReader(p);
		r.u8();
		const code = r.u16();
		if (p[3] === 0x23) r.bytes(6);
		return new Error(`mysql error ${code}: ${p.subarray(r.at).toString("utf8")}`);
	}

	private async start(options: MysqlOptions) {
		const address = await publicAddress(options.host);
		const raw = await new Promise<Socket>((resolve, reject) => {
			const s = net.connect({ host: address, port: options.port });
			const timer = setTimeout(() => {
				s.destroy();
				reject(new Error("mysql connection timed out"));
			}, this.timeoutMs);
			s.once("connect", () => {
				clearTimeout(timer);
				resolve(s);
			});
			s.once("error", reject);
		});
		this.attach(raw);
		const hello = await this.packet();
		if (hello[0] === 0xff) throw this.errorOf(hello);
		const r = new PacketReader(hello);
		r.u8();
		this.serverVersion = r.cstring();
		this.isMaria = /mariadb/i.test(this.serverVersion);
		r.u32();
		const saltA = r.bytes(8);
		r.u8();
		const capLow = r.u16();
		r.u8();
		r.u16();
		const capHigh = r.u16();
		const authLen = r.u8();
		r.bytes(10);
		const saltB = r.bytes(Math.max(13, authLen - 8) - 1);
		this.salt = Buffer.concat([saltA, saltB]);
		r.u8();
		const plugin = r.cstring() || "mysql_native_password";
		const serverCaps = capLow | (capHigh << 16);
		let caps = 0x1 | 0x200 | 0x8000 | 0x80000 | 0x2000 | 0x8 * (options.database ? 1 : 0);
		if (options.ssl) {
			if ((serverCaps & 0x800) === 0) throw new Error("the mysql server does not support TLS");
			caps |= 0x800;
			const ssl = Buffer.alloc(32);
			ssl.writeUInt32LE(caps, 0);
			ssl.writeUInt32LE(0x1000000, 4);
			ssl[8] = 45;
			this.write(ssl);
			const secured = await new Promise<Socket>((resolve, reject) => {
				raw.removeAllListeners("data");
				raw.removeAllListeners("close");
				raw.removeAllListeners("error");
				const s = tlsConnect({
					socket: raw,
					servername: net.isIP(options.host) ? undefined : options.host,
					rejectUnauthorized: options.verify !== false,
				});
				s.once("secureConnect", () => resolve(s));
				s.once("error", reject);
			});
			this.attach(secured);
		}
		const scramble = plugin === "caching_sha2_password" ? cachingScramble : nativeScramble;
		const token = scramble(options.password, this.salt);
		const body = Buffer.concat([
			(() => {
				const b = Buffer.alloc(32);
				b.writeUInt32LE(caps, 0);
				b.writeUInt32LE(0x1000000, 4);
				b[8] = 45;
				return b;
			})(),
			Buffer.from(`${options.user}\0`),
			Buffer.from([token.length]),
			token,
			options.database ? Buffer.from(`${options.database}\0`) : Buffer.alloc(0),
			Buffer.from(`${plugin}\0`),
		]);
		this.write(body);
		await this.finishAuth(options, plugin);
	}

	private async finishAuth(options: MysqlOptions, startPlugin: string) {
		let plugin = startPlugin;
		for (let i = 0; i < 6; i++) {
			const p = await this.packet();
			if (p[0] === 0x00) return;
			if (p[0] === 0xff) throw this.errorOf(p);
			if (p[0] === 0xfe) {
				const r = new PacketReader(p);
				r.u8();
				plugin = r.cstring();
				const data = Buffer.from(r.buf.subarray(r.at));
				this.salt = data.subarray(0, data.length > 20 ? 20 : data.length);
				if (data.length > 0 && data[data.length - 1] === 0) this.salt = data.subarray(0, data.length - 1);
				const scramble =
					plugin === "caching_sha2_password" ? cachingScramble : plugin === "mysql_native_password" ? nativeScramble : null;
				if (!scramble) throw new Error(`unsupported mysql auth plugin ${plugin}`);
				this.write(scramble(options.password, this.salt));
				continue;
			}
			if (p[0] === 0x01 && plugin === "caching_sha2_password") {
				if (p[1] === 0x03) continue;
				if (p[1] === 0x04) {
					if (options.ssl) {
						this.write(Buffer.from(`${options.password}\0`));
						continue;
					}
					this.write(Buffer.from([0x02]));
					const key = await this.packet();
					const pem = key.subarray(1).toString();
					const pw = Buffer.from(`${options.password}\0`);
					const mixed = Buffer.from(pw.map((v, idx) => v ^ this.salt[idx % this.salt.length]));
					this.write(
						publicEncrypt({ key: pem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha1" }, mixed),
					);
					continue;
				}
			}
			throw new Error("unexpected mysql authentication reply");
		}
		throw new Error("mysql authentication did not finish");
	}

	async query(sql: string): Promise<{ columns: string[]; rows: Row[] }> {
		this.seq = 0;
		this.write(Buffer.concat([Buffer.from([0x03]), Buffer.from(sql)]));
		const first = await this.packet();
		if (first[0] === 0xff) throw this.errorOf(first);
		if (first[0] === 0x00) return { columns: [], rows: [] };
		const count = new PacketReader(first).lenenc() ?? 0;
		const columns: string[] = [];
		for (let i = 0; i < count; i++) {
			const def = new PacketReader(await this.packet());
			for (let k = 0; k < 4; k++) def.lenencBytes();
			columns.push(def.lenencBytes()?.toString("utf8") ?? "");
		}
		const rows: Row[] = [];
		const eof = await this.packet();
		if (eof[0] !== 0xfe) throw new Error("expected end of column definitions");
		for (;;) {
			const p = await this.packet();
			if (p[0] === 0xff) throw this.errorOf(p);
			if (p[0] === 0xfe && p.length < 9) break;
			const r = new PacketReader(p);
			const row: Row = [];
			for (let i = 0; i < count; i++) row.push(r.lenencBytes()?.toString("utf8") ?? null);
			rows.push(row);
		}
		return { columns, rows };
	}

	async records(sql: string) {
		const { columns, rows } = await this.query(sql);
		return rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]])) as Record<string, string | null>);
	}

	startDump(file: string, position: number, serverId: number) {
		this.seq = 0;
		const body = Buffer.alloc(11 + Buffer.byteLength(file));
		body[0] = 0x12;
		body.writeUInt32LE(position, 1);
		body.writeUInt16LE(0x01, 5);
		body.writeUInt32LE(serverId, 7);
		body.write(file, 11);
		this.write(body);
	}

	close() {
		try {
			this.socket.destroy();
		} catch {}
	}
}
