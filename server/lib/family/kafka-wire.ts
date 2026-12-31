import net, { type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { gunzipSync } from "node:zlib";
import { publicAddress } from "../egress";

export type KafkaOptions = {
	brokers: string[];
	clientId?: string;
	tls?: boolean;
	verify?: boolean;
	username?: string;
	password?: string;
	timeoutMs?: number;
};

export type KafkaMessage = {
	partition: number;
	offset: number;
	timestamp: number;
	key: Buffer | null;
	value: Buffer | null;
	headers: Array<[string, string]>;
};

class Writer {
	private parts: Buffer[] = [];
	i8(v: number) {
		this.parts.push(Buffer.from([v & 0xff]));
		return this;
	}
	i16(v: number) {
		const b = Buffer.alloc(2);
		b.writeInt16BE(v);
		this.parts.push(b);
		return this;
	}
	i32(v: number) {
		const b = Buffer.alloc(4);
		b.writeInt32BE(v);
		this.parts.push(b);
		return this;
	}
	i64(v: bigint) {
		const b = Buffer.alloc(8);
		b.writeBigInt64BE(v);
		this.parts.push(b);
		return this;
	}
	string(v: string | null) {
		if (v === null) return this.i16(-1);
		const b = Buffer.from(v, "utf8");
		this.i16(b.length);
		this.parts.push(b);
		return this;
	}
	bytes(v: Buffer) {
		this.i32(v.length);
		this.parts.push(v);
		return this;
	}
	done() {
		return Buffer.concat(this.parts);
	}
}

class Reader {
	at = 0;
	constructor(readonly buf: Buffer) {}
	get left() {
		return this.buf.length - this.at;
	}
	i8() {
		return this.buf.readInt8(this.at++);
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
	i64() {
		const v = this.buf.readBigInt64BE(this.at);
		this.at += 8;
		return v;
	}
	string() {
		const n = this.i16();
		if (n < 0) return null;
		const v = this.buf.toString("utf8", this.at, this.at + n);
		this.at += n;
		return v;
	}
	bytes(n: number) {
		const v = this.buf.subarray(this.at, this.at + n);
		this.at += n;
		return v;
	}
	varint() {
		let shift = 0;
		let result = 0n;
		for (;;) {
			const b = this.buf[this.at++];
			result |= BigInt(b & 0x7f) << BigInt(shift);
			if ((b & 0x80) === 0) break;
			shift += 7;
			if (shift > 63) throw new Error("kafka varint too long");
		}
		return (result >> 1n) ^ -(result & 1n);
	}
}

const ERRORS: Record<number, string> = {
	1: "offset out of range",
	3: "unknown topic or partition",
	5: "leader not available",
	6: "not leader for partition",
	29: "topic authorization failed",
	31: "cluster authorization failed",
	58: "sasl authentication failed",
};

const fail = (code: number, what: string) =>
	new Error(`kafka ${what}: ${ERRORS[code] ?? `error ${code}`}`);

export const parseRecordBatches = (data: Buffer, partition: number): KafkaMessage[] => {
	const out: KafkaMessage[] = [];
	let at = 0;
	while (data.length - at >= 61) {
		const baseOffset = data.readBigInt64BE(at);
		const length = data.readInt32BE(at + 8);
		if (data.length - at - 12 < length) break;
		const batch = data.subarray(at + 12, at + 12 + length);
		at += 12 + length;
		const magic = batch.readInt8(4);
		if (magic !== 2) throw new Error(`unsupported kafka message format ${magic}`);
		const attributes = batch.readInt16BE(9);
		if (attributes & 0x20) continue;
		const firstTimestamp = batch.readBigInt64BE(15);
		const count = batch.readInt32BE(45);
		let body = batch.subarray(49);
		const codec = attributes & 7;
		if (codec === 1) body = gunzipSync(body);
		else if (codec !== 0)
			throw new Error(
				`kafka topic uses ${["none", "gzip", "snappy", "lz4", "zstd"][codec]} compression, which this client cannot read`,
			);
		const r = new Reader(Buffer.from(body));
		for (let i = 0; i < count; i++) {
			const size = Number(r.varint());
			const end = r.at + size;
			r.i8();
			const timestampDelta = r.varint();
			const offsetDelta = r.varint();
			const keyLength = Number(r.varint());
			const key = keyLength < 0 ? null : Buffer.from(r.bytes(keyLength));
			const valueLength = Number(r.varint());
			const value = valueLength < 0 ? null : Buffer.from(r.bytes(valueLength));
			const headerCount = Number(r.varint());
			const headers: Array<[string, string]> = [];
			for (let h = 0; h < headerCount; h++) {
				const kl = Number(r.varint());
				const hk = r.bytes(kl).toString("utf8");
				const vl = Number(r.varint());
				headers.push([hk, vl < 0 ? "" : r.bytes(vl).toString("utf8")]);
			}
			r.at = end;
			out.push({
				partition,
				offset: Number(baseOffset + offsetDelta),
				timestamp: Number(firstTimestamp + timestampDelta),
				key,
				value,
				headers,
			});
		}
	}
	return out;
};

class Broker {
	private socket!: Socket;
	private buffer = Buffer.alloc(0);
	private wake?: () => void;
	private failure: Error | null = null;
	private correlation = 1;

	constructor(
		readonly host: string,
		readonly port: number,
		private readonly options: KafkaOptions,
	) {}

	async connect() {
		const timeout = this.options.timeoutMs ?? 15000;
		const useTls = this.options.tls === true;
		const address = await publicAddress(this.host);
		this.socket = await new Promise<Socket>((resolve, reject) => {
			const s = useTls
				? tlsConnect({
						host: address,
						port: this.port,
						servername: net.isIP(this.host) ? undefined : this.host,
						rejectUnauthorized: this.options.verify !== false,
					})
				: net.connect({ host: address, port: this.port });
			const timer = setTimeout(() => {
				s.destroy();
				reject(new Error(`kafka broker ${this.host}:${this.port} timed out`));
			}, timeout);
			s.once(useTls ? "secureConnect" : "connect", () => {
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
			this.failure = this.failure ?? e ?? new Error("kafka connection closed");
			this.wake?.();
		};
		this.socket.on("error", stop);
		this.socket.on("close", () => stop());
		if (this.options.username !== undefined && this.options.username !== "")
			await this.saslPlain();
	}

	private async take(n: number, waitMs: number) {
		const deadline = Date.now() + waitMs;
		while (this.buffer.length < n) {
			if (this.failure) throw this.failure;
			if (Date.now() > deadline) throw new Error("kafka broker timed out");
			await new Promise<void>((resolve) => {
				this.wake = resolve;
				setTimeout(resolve, 200);
			});
		}
		const out = this.buffer.subarray(0, n);
		this.buffer = this.buffer.subarray(n);
		return out;
	}

	async call(api: number, version: number, body: Buffer, waitMs = 30000) {
		const id = this.correlation++;
		const head = new Writer()
			.i16(api)
			.i16(version)
			.i32(id)
			.string(this.options.clientId ?? "fossantir")
			.done();
		const payload = Buffer.concat([head, body]);
		const frame = Buffer.alloc(4);
		frame.writeInt32BE(payload.length);
		this.socket.write(Buffer.concat([frame, payload]));
		const size = (await this.take(4, waitMs)).readInt32BE(0);
		if (size < 4 || size > 128 * 1024 * 1024) throw new Error("invalid kafka response size");
		const reply = Buffer.from(await this.take(size, waitMs));
		if (reply.readInt32BE(0) !== id) throw new Error("kafka correlation id mismatch");
		return new Reader(reply.subarray(4));
	}

	private async saslPlain() {
		const handshake = await this.call(17, 1, new Writer().string("PLAIN").done());
		const code = handshake.i16();
		if (code !== 0) throw fail(code, "sasl handshake");
		const token = Buffer.from(
			`\0${this.options.username}\0${this.options.password ?? ""}`,
		);
		const reply = await this.call(36, 0, new Writer().bytes(token).done());
		const authCode = reply.i16();
		if (authCode !== 0) throw fail(authCode, `sasl login (${reply.string() ?? ""})`);
	}

	close() {
		this.socket?.destroy();
	}
}

type Metadata = {
	brokers: Map<number, { host: string; port: number }>;
	topics: Map<string, { partitions: Array<{ id: number; leader: number }> }>;
};

export class KafkaClient {
	private brokers = new Map<string, Broker>();
	private metadata: Metadata | null = null;

	constructor(private readonly options: KafkaOptions) {}

	private async broker(host: string, port: number) {
		const key = `${host}:${port}`;
		const found = this.brokers.get(key);
		if (found) return found;
		const broker = new Broker(host, port, this.options);
		await broker.connect();
		this.brokers.set(key, broker);
		return broker;
	}

	private async bootstrap() {
		let last: Error | null = null;
		for (const entry of this.options.brokers) {
			const at = entry.lastIndexOf(":");
			const host = at < 0 ? entry : entry.slice(0, at);
			const port = at < 0 ? 9092 : Number(entry.slice(at + 1));
			try {
				return await this.broker(host, port);
			} catch (e) {
				last = e as Error;
			}
		}
		throw last ?? new Error("no kafka brokers configured");
	}

	async loadMetadata(topics: string[] | null) {
		const entry = await this.bootstrap();
		const w = new Writer();
		if (topics === null) w.i32(-1);
		else {
			w.i32(topics.length);
			for (const t of topics) w.string(t);
		}
		w.i8(0);
		const r = await entry.call(3, 4, w.done());
		r.i32();
		const brokers = new Map<number, { host: string; port: number }>();
		for (let i = r.i32(); i > 0; i--) {
			const id = r.i32();
			const host = r.string() ?? "";
			const port = r.i32();
			r.string();
			brokers.set(id, { host, port });
		}
		r.string();
		r.i32();
		const found = new Map<string, { partitions: Array<{ id: number; leader: number }> }>();
		for (let i = r.i32(); i > 0; i--) {
			const code = r.i16();
			const name = r.string() ?? "";
			r.i8();
			const partitions: Array<{ id: number; leader: number }> = [];
			for (let p = r.i32(); p > 0; p--) {
				const pcode = r.i16();
				const id = r.i32();
				const leader = r.i32();
				for (let n = r.i32(); n > 0; n--) r.i32();
				for (let n = r.i32(); n > 0; n--) r.i32();
				if (pcode === 0) partitions.push({ id, leader });
			}
			if (code !== 0 && topics !== null) throw fail(code, `topic ${name}`);
			found.set(name, { partitions });
		}
		this.metadata = { brokers, topics: found };
		return this.metadata;
	}

	async topics() {
		const md = await this.loadMetadata(null);
		return [...md.topics.keys()].filter((t) => !t.startsWith("__")).sort();
	}

	async partitions(topic: string) {
		const md = await this.loadMetadata([topic]);
		const info = md.topics.get(topic);
		if (!info || info.partitions.length === 0) throw new Error(`kafka topic ${topic} has no partitions`);
		return info.partitions.map((p) => p.id).sort((a, b) => a - b);
	}

	private async leader(topic: string, partition: number) {
		const md = this.metadata ?? (await this.loadMetadata([topic]));
		const info = md.topics.get(topic)?.partitions.find((p) => p.id === partition);
		const broker = info ? md.brokers.get(info.leader) : undefined;
		if (!broker) throw new Error(`kafka partition ${partition} has no leader`);
		return this.broker(broker.host, broker.port);
	}

	async offsets(topic: string, partition: number, when: "earliest" | "latest") {
		const broker = await this.leader(topic, partition);
		const w = new Writer().i32(-1).i32(1).string(topic).i32(1).i32(partition).i64(when === "earliest" ? -2n : -1n);
		const r = await broker.call(2, 1, w.done());
		r.i32();
		r.string();
		r.i32();
		r.i32();
		const code = r.i16();
		if (code !== 0) throw fail(code, "list offsets");
		r.i64();
		return Number(r.i64());
	}

	async fetch(
		topic: string,
		partition: number,
		offset: number,
		maxBytes: number,
		maxWaitMs: number,
	): Promise<{ messages: KafkaMessage[]; highWatermark: number }> {
		const broker = await this.leader(topic, partition);
		const w = new Writer()
			.i32(-1)
			.i32(maxWaitMs)
			.i32(1)
			.i32(maxBytes)
			.i8(0)
			.i32(1)
			.string(topic)
			.i32(1)
			.i32(partition)
			.i64(BigInt(offset))
			.i32(maxBytes);
		const r = await broker.call(1, 4, w.done(), maxWaitMs + 30000);
		r.i32();
		r.i32();
		r.string();
		r.i32();
		r.i32();
		const code = r.i16();
		if (code !== 0) throw fail(code, `fetch ${topic}/${partition}`);
		const highWatermark = Number(r.i64());
		r.i64();
		const aborted = r.i32();
		for (let i = 0; i < Math.max(aborted, 0); i++) {
			r.i64();
			r.i64();
		}
		const size = r.i32();
		const data = size > 0 ? Buffer.from(r.bytes(size)) : Buffer.alloc(0);
		return {
			messages: parseRecordBatches(data, partition).filter((m) => m.offset >= offset),
			highWatermark,
		};
	}

	close() {
		for (const b of this.brokers.values()) b.close();
		this.brokers.clear();
	}
}
