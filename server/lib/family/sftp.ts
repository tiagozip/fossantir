import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigError, type Entry, flag, intOf, text } from "./core";
import { defineFiles } from "./files";
import { publicAddress } from "../egress";

class Writer {
	private parts: Buffer[] = [];
	u8(v: number) {
		this.parts.push(Buffer.from([v]));
		return this;
	}
	u32(v: number) {
		const b = Buffer.alloc(4);
		b.writeUInt32BE(v);
		this.parts.push(b);
		return this;
	}
	u64(v: number) {
		const b = Buffer.alloc(8);
		b.writeBigUInt64BE(BigInt(v));
		this.parts.push(b);
		return this;
	}
	str(v: string | Buffer) {
		const b = typeof v === "string" ? Buffer.from(v, "utf8") : v;
		this.u32(b.length);
		this.parts.push(b);
		return this;
	}
	build() {
		return Buffer.concat(this.parts);
	}
}

class Reader {
	pos = 0;
	constructor(readonly buf: Buffer) {}
	u8() {
		return this.buf[this.pos++];
	}
	u32() {
		const v = this.buf.readUInt32BE(this.pos);
		this.pos += 4;
		return v;
	}
	u64() {
		const v = this.buf.readBigUInt64BE(this.pos);
		this.pos += 8;
		return Number(v);
	}
	bytes() {
		const length = this.u32();
		if (this.pos + length > this.buf.length) throw new Error("short sftp packet");
		const out = this.buf.subarray(this.pos, this.pos + length);
		this.pos += length;
		return out;
	}
	str() {
		return this.bytes().toString("utf8");
	}
}

type Attrs = { size?: number; permissions?: number; mtime?: number };

const readAttrs = (r: Reader): Attrs => {
	const flags = r.u32();
	const attrs: Attrs = {};
	if (flags & 1) attrs.size = r.u64();
	if (flags & 2) {
		r.u32();
		r.u32();
	}
	if (flags & 4) attrs.permissions = r.u32();
	if (flags & 8) {
		r.u32();
		attrs.mtime = r.u32();
	}
	if (flags & 0x80000000) {
		const count = r.u32();
		for (let i = 0; i < count; i++) {
			r.bytes();
			r.bytes();
		}
	}
	return attrs;
};

const isDir = (attrs: Attrs) =>
	attrs.permissions !== undefined && (attrs.permissions & 0o170000) === 0o040000;

type Packet = { type: number; reader: Reader };

const FXP = {
	INIT: 1,
	VERSION: 2,
	OPEN: 3,
	CLOSE: 4,
	READ: 5,
	OPENDIR: 11,
	READDIR: 12,
	STAT: 17,
	STATUS: 101,
	HANDLE: 102,
	DATA: 103,
	NAME: 104,
	ATTRS: 105,
};

export class SftpClient {
	private buffer = Buffer.alloc(0);
	private waiting = new Map<number, (p: Packet) => void>();
	private failure?: Error;
	private nextId = 1;
	private dir: string;
	private stderr = "";
	private proc: ReturnType<typeof Bun.spawn>;
	private onVersion?: (p: Packet) => void;

	constructor(config: Record<string, unknown>) {
		const host = text(config, "host");
		const username = text(config, "username");
		const privateKey = typeof config.privateKey === "string" ? config.privateKey : "";
		if (!host || !username)
			throw new ConfigError("config.host and config.username are required");
		if (/^-|\s/.test(host) || /^-|[\s@]/.test(username))
			throw new ConfigError("config.host and config.username can't start with - or contain spaces");
		const password = typeof config.password === "string" ? config.password : "";
		if (!privateKey && !password)
			throw new ConfigError("set config.privateKey or config.password");
		const hostKey = text(config, "hostKey");
		if (!hostKey && !flag(config, "trustUnknownHost"))
			throw new ConfigError(
				"set config.hostKey to the server public key line, or config.trustUnknownHost to skip host verification",
			);
		const port = intOf(config, "port", 22);
		this.dir = mkdtempSync(join(tmpdir(), "fossantir-sftp-"));
		const keyFile = join(this.dir, "key");
		if (privateKey) {
			writeFileSync(keyFile, privateKey.endsWith("\n") ? privateKey : `${privateKey}\n`, {
				mode: 0o600,
			});
			chmodSync(keyFile, 0o600);
		}
		const askpass = join(this.dir, "askpass");
		if (!privateKey) {
			writeFileSync(askpass, '#!/bin/sh\nprintf "%s\\n" "$FOSSANTIR_SFTP_PASSWORD"\n', {
				mode: 0o700,
			});
			chmodSync(askpass, 0o700);
		}
		const known = join(this.dir, "known_hosts");
		writeFileSync(known, hostKey ? `[${host}]:${port} ${hostKey}\n` : "");
		const args = [
			"ssh",
			"-s",
			"-p",
			String(port),
			...(privateKey
				? ["-i", keyFile, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes"]
				: [
						"-o",
						"PreferredAuthentications=password,keyboard-interactive",
						"-o",
						"PubkeyAuthentication=no",
						"-o",
						"NumberOfPasswordPrompts=1",
					]),
			"-o",
			"ConnectTimeout=10",
			"-o",
			"LogLevel=ERROR",
			"-o",
			`StrictHostKeyChecking=${hostKey ? "yes" : "no"}`,
			"-o",
			`UserKnownHostsFile=${hostKey ? known : "/dev/null"}`,
			`${username}@${host}`,
			"sftp",
		];
		this.proc = Bun.spawn(args, {
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
			env: privateKey
				? process.env
				: {
						...process.env,
						SSH_ASKPASS: askpass,
						SSH_ASKPASS_REQUIRE: "force",
						FOSSANTIR_SFTP_PASSWORD: password,
						DISPLAY: process.env.DISPLAY ?? "none",
					},
		});
		this.pump(this.proc.stdout as ReadableStream<Uint8Array>);
		this.collectStderr(this.proc.stderr as ReadableStream<Uint8Array>);
		this.proc.exited.then((code) => {
			this.fail(
				new Error(
					`ssh exited with code ${code}${this.stderr.trim() ? `: ${this.stderr.trim().slice(0, 300)}` : ""}`,
				),
			);
		});
	}

	private fail(error: Error) {
		this.failure ??= error;
		for (const [, resolve] of this.waiting) resolve({ type: -1, reader: new Reader(Buffer.alloc(0)) });
		this.waiting.clear();
		this.onVersion?.({ type: -1, reader: new Reader(Buffer.alloc(0)) });
	}

	private async collectStderr(stream: ReadableStream<Uint8Array>) {
		for await (const chunk of stream) this.stderr += Buffer.from(chunk).toString();
	}

	private async pump(stream: ReadableStream<Uint8Array>) {
		for await (const chunk of stream) {
			this.buffer = Buffer.concat([this.buffer, chunk]);
			while (this.buffer.length >= 4) {
				const length = this.buffer.readUInt32BE(0);
				if (length > 1 << 20) {
					this.fail(new Error("sftp packet too large"));
					return;
				}
				if (this.buffer.length < 4 + length) break;
				const body = this.buffer.subarray(4, 4 + length);
				this.buffer = this.buffer.subarray(4 + length);
				const reader = new Reader(Buffer.from(body));
				const type = reader.u8();
				if (type === FXP.VERSION) {
					this.onVersion?.({ type, reader });
					continue;
				}
				const id = reader.u32();
				this.waiting.get(id)?.({ type, reader });
				this.waiting.delete(id);
			}
		}
	}

	private send(payload: Buffer) {
		const frame = Buffer.concat([Buffer.alloc(4), payload]);
		frame.writeUInt32BE(payload.length, 0);
		const sink = this.proc.stdin as { write: (b: Buffer) => number; flush?: () => void };
		sink.write(frame);
		sink.flush?.();
	}

	async start() {
		const version = new Promise<Packet>((resolve) => {
			this.onVersion = resolve;
		});
		this.send(new Writer().u8(FXP.INIT).u32(3).build());
		const packet = await version;
		if (packet.type !== FXP.VERSION)
			throw this.failure ?? new Error("sftp handshake failed");
	}

	private request(build: (w: Writer, id: number) => void): Promise<Packet> {
		if (this.failure) return Promise.reject(this.failure);
		const id = this.nextId++;
		const w = new Writer();
		build(w, id);
		return new Promise((resolve, reject) => {
			this.waiting.set(id, (packet) => {
				if (packet.type === -1) reject(this.failure ?? new Error("sftp connection closed"));
				else resolve(packet);
			});
			this.send(w.build());
		});
	}

	private status(packet: Packet, path: string) {
		const code = packet.reader.u32();
		const message = packet.reader.str();
		return { code, message: `${message || "sftp error"} (${path})` };
	}

	private expect(packet: Packet, type: number, path: string) {
		if (packet.type === type) return packet.reader;
		if (packet.type === FXP.STATUS) throw new Error(this.status(packet, path).message);
		throw new Error(`unexpected sftp reply ${packet.type}`);
	}

	async list(path: string): Promise<Array<{ name: string; attrs: Attrs }>> {
		const opened = await this.request((w, id) => w.u8(FXP.OPENDIR).u32(id).str(path));
		const handle = Buffer.from(this.expect(opened, FXP.HANDLE, path).bytes());
		const out: Array<{ name: string; attrs: Attrs }> = [];
		try {
			for (let i = 0; i < 10000; i++) {
				const page = await this.request((w, id) => w.u8(FXP.READDIR).u32(id).str(handle));
				if (page.type === FXP.STATUS) {
					const status = this.status(page, path);
					if (status.code === 1) break;
					throw new Error(status.message);
				}
				const r = this.expect(page, FXP.NAME, path);
				const count = r.u32();
				for (let n = 0; n < count; n++) {
					const name = r.str();
					r.str();
					const attrs = readAttrs(r);
					if (name !== "." && name !== "..") out.push({ name, attrs });
				}
			}
		} finally {
			await this.request((w, id) => w.u8(FXP.CLOSE).u32(id).str(handle)).catch(() => undefined);
		}
		return out;
	}

	async stat(path: string): Promise<Attrs | undefined> {
		const reply = await this.request((w, id) => w.u8(FXP.STAT).u32(id).str(path));
		if (reply.type === FXP.STATUS) {
			const status = this.status(reply, path);
			if (status.code === 2) return undefined;
			throw new Error(status.message);
		}
		return readAttrs(this.expect(reply, FXP.ATTRS, path));
	}

	async read(path: string, maxBytes: number): Promise<Uint8Array> {
		const opened = await this.request((w, id) => w.u8(FXP.OPEN).u32(id).str(path).u32(1).u32(0));
		const handle = Buffer.from(this.expect(opened, FXP.HANDLE, path).bytes());
		const chunks: Buffer[] = [];
		let offset = 0;
		const size = 32768;
		try {
			while (true) {
				const window = await Promise.all(
					Array.from({ length: 8 }, (_, i) =>
						this.request((w, id) =>
							w.u8(FXP.READ).u32(id).str(handle).u64(offset + i * size).u32(size),
						),
					),
				);
				let ended = false;
				for (const reply of window) {
					if (reply.type === FXP.STATUS) {
						const status = this.status(reply, path);
						if (status.code === 1) {
							ended = true;
							break;
						}
						throw new Error(status.message);
					}
					const data = Buffer.from(this.expect(reply, FXP.DATA, path).bytes());
					chunks.push(data);
					offset += data.length;
					if (offset > maxBytes) throw new ConfigError(`${path} is larger than config.maxFileBytes`);
					if (data.length < size) {
						ended = true;
						break;
					}
				}
				if (ended) break;
			}
		} finally {
			await this.request((w, id) => w.u8(FXP.CLOSE).u32(id).str(handle)).catch(() => undefined);
		}
		return new Uint8Array(Buffer.concat(chunks));
	}

	close() {
		try {
			(this.proc.stdin as { end?: () => void }).end?.();
		} catch {}
		this.proc.kill();
		rmSync(this.dir, { recursive: true, force: true });
	}
}

const withSftp = async <T>(
	config: Record<string, unknown>,
	run: (client: SftpClient) => Promise<T>,
) => {
	const host = text(config, "host");
	const client = new SftpClient(host ? { ...config, host: await publicAddress(host) } : config);
	try {
		await client.start();
		return await run(client);
	} finally {
		client.close();
	}
};

const entryOf = (dir: string, name: string, attrs: Attrs): Entry => {
	const path = dir === "" || dir === "/" ? `${dir}${name}` : `${dir.replace(/\/$/, "")}/${name}`;
	return isDir(attrs)
		? { name, path, kind: "directory" }
		: {
				name,
				path,
				kind: "file",
				size: attrs.size,
				modifiedAt: attrs.mtime ? new Date(attrs.mtime * 1000).toISOString() : undefined,
			};
};

const walk = async (
	client: SftpClient,
	dir: string,
	recursive: boolean,
	out: Entry[],
	depth: number,
) => {
	if (out.length > 100000) throw new ConfigError("too many files under this path");
	for (const { name, attrs } of await client.list(dir || ".")) {
		const entry = entryOf(dir, name, attrs);
		if (entry.kind === "directory") {
			if (recursive && depth < 8) await walk(client, entry.path, true, out, depth + 1);
			else if (!recursive) out.push(entry);
			continue;
		}
		out.push(entry);
	}
};

export const sftpKind = defineFiles({
	id: "sftp",
	name: "SFTP",
	description:
		"read csv, json, parquet, avro and excel files from an sftp server using a private key or password, optionally only new or changed files",
	category: "file-transfer",
	absolute: true,
	fields: [
		{ key: "host", label: "Host", required: true },
		{ key: "port", label: "Port", required: false, type: "number", default: 22 },
		{ key: "username", label: "Username", required: true },
		{ key: "password", label: "Password", required: false, secret: true, help: "Used when no private key is set." },
		{
			key: "privateKey",
			label: "Private key",
			required: true,
			secret: true,
			help: "OpenSSH or PEM private key without a passphrase.",
		},
		{
			key: "hostKey",
			label: "Host public key",
			required: false,
			help: "The server key line, for example ssh-ed25519 AAAA...",
		},
		{ key: "trustUnknownHost", label: "Skip host key check", required: false, type: "boolean" },
	],
	ls: (config, dir, recursive) =>
		withSftp(config, async (client) => {
			const out: Entry[] = [];
			if (dir) {
				const attrs = await client.stat(dir);
				if (attrs && !isDir(attrs)) {
					const name = dir.slice(dir.lastIndexOf("/") + 1);
					return [entryOf(dir.slice(0, dir.lastIndexOf("/")), name, attrs)];
				}
			}
			await walk(client, dir, recursive, out, 0);
			return out;
		}),
	stat: (config, path) =>
		withSftp(config, async (client) => {
			const attrs = await client.stat(path);
			if (!attrs || isDir(attrs)) return undefined;
			const name = path.slice(path.lastIndexOf("/") + 1);
			return { ...entryOf(path.slice(0, path.lastIndexOf("/")), name, attrs), path };
		}),
	fetch: (config, path) =>
		withSftp(config, (client) => client.read(path, intOf(config, "maxFileBytes", 67108864))),
	probe: (config) =>
		withSftp(config, async (client) => {
			await client.list(text(config, "path") || ".");
			return "connected";
		}),
});
