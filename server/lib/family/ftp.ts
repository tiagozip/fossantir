import net, { type Socket } from "node:net";
import { connect as tlsConnect, type TLSSocket } from "node:tls";
import { ConfigError, type Entry, intOf, text, withTimeout } from "./core";
import { defineFiles } from "./files";
import { publicAddress } from "../egress";

type Reply = { code: number; text: string };

export type FtpTls = {
	mode: "none" | "explicit" | "implicit";
	verify: boolean;
	host: string;
};

class Control {
	private buffer = "";
	private lines: string[] = [];
	private wake?: () => void;
	private closed = false;
	socket!: Socket;
	secure = false;
	tls: FtpTls = { mode: "none", verify: true, host: "" };

	static async open(host: string, port: number, tls: FtpTls) {
		const control = new Control();
		control.tls = tls;
		const address = await publicAddress(host);
		const raw =
			tls.mode === "implicit"
				? await new Promise<Socket>((resolve, reject) => {
						const s = tlsConnect({
							host: address,
							port,
							servername: net.isIP(host) ? undefined : host,
							rejectUnauthorized: tls.verify,
						});
						s.once("secureConnect", () => resolve(s));
						s.once("error", reject);
					})
				: await new Promise<Socket>((resolve, reject) => {
						const s = net.connect({ host: address, port });
						s.once("connect", () => resolve(s));
						s.once("error", reject);
					});
		control.secure = tls.mode === "implicit";
		control.attach(raw);
		return control;
	}

	private attach(socket: Socket) {
		this.socket = socket;
		socket.on("data", (chunk) => this.feed(Buffer.from(chunk).toString("utf8")));
		const stop = () => {
			this.closed = true;
			this.wake?.();
		};
		socket.on("close", stop);
		socket.on("error", stop);
	}

	async upgrade() {
		const raw = this.socket;
		raw.removeAllListeners("data");
		raw.removeAllListeners("close");
		raw.removeAllListeners("error");
		const secured = await new Promise<Socket>((resolve, reject) => {
			const s = tlsConnect({
				socket: raw,
				servername: net.isIP(this.tls.host) ? undefined : this.tls.host,
				rejectUnauthorized: this.tls.verify,
			});
			s.once("secureConnect", () => resolve(s));
			s.once("error", reject);
		});
		this.secure = true;
		this.attach(secured);
	}

	session() {
		return (this.socket as TLSSocket).getSession?.();
	}

	private feed(chunk: string) {
		this.buffer += chunk;
		let index = this.buffer.indexOf("\r\n");
		while (index >= 0) {
			this.lines.push(this.buffer.slice(0, index));
			this.buffer = this.buffer.slice(index + 2);
			index = this.buffer.indexOf("\r\n");
		}
		this.wake?.();
	}

	private async line() {
		while (this.lines.length === 0) {
			if (this.closed) throw new Error("ftp connection closed");
			await new Promise<void>((resolve) => {
				this.wake = resolve;
			});
		}
		return this.lines.shift() as string;
	}

	async reply(): Promise<Reply> {
		const first = await this.line();
		const code = Number(first.slice(0, 3));
		if (!Number.isInteger(code)) throw new Error(`bad ftp reply: ${first.slice(0, 80)}`);
		let body = first.slice(4);
		if (first[3] === "-") {
			while (true) {
				const next = await this.line();
				body += `\n${next.slice(4)}`;
				if (next.startsWith(`${code} `)) break;
			}
		}
		return { code, text: body };
	}

	async send(command: string): Promise<Reply> {
		if (/[\r\n]/.test(command)) throw new ConfigError("ftp command contains a line break");
		this.socket.write(`${command}\r\n`);
		return this.reply();
	}

	close() {
		try {
			this.socket.write("QUIT\r\n");
			this.socket.end();
		} catch {}
	}
}

const need = (reply: Reply, ok: number[], what: string) => {
	if (!ok.includes(reply.code)) throw new Error(`ftp ${what} failed: ${reply.code} ${reply.text.slice(0, 120)}`);
	return reply;
};

const openData = async (control: Control, host: string) => {
	const pasv = await control.send("PASV");
	need(pasv, [227], "PASV");
	const m = pasv.text.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/);
	if (!m) throw new Error("could not read the ftp passive port");
	const port = Number(m[5]) * 256 + Number(m[6]);
	const address = await publicAddress(host);
	const chunks: Buffer[] = [];
	let done: () => void = () => undefined;
	const finished = new Promise<void>((resolve) => {
		done = resolve;
	});
	const socket = await new Promise<Socket>((resolve, reject) => {
		const protectedData = control.secure;
		const s = protectedData
			? tlsConnect({
					host: address,
					port,
					servername: net.isIP(host) ? undefined : host,
					rejectUnauthorized: control.tls.verify,
					session: control.session(),
				})
			: net.connect({ host: address, port });
		s.once(protectedData ? "secureConnect" : "connect", () => resolve(s));
		s.once("error", reject);
	});
	socket.on("data", (chunk) => {
		chunks.push(Buffer.from(chunk));
	});
	socket.on("close", () => done());
	socket.on("error", () => done());
	return {
		finished,
		bytes: () => new Uint8Array(Buffer.concat(chunks)),
		close: () => socket.end(),
	};
};

const retrieve = async (control: Control, host: string, command: string, maxBytes: number) => {
	const data = await openData(control, host);
	const start = await control.send(command);
	need(start, [125, 150], command.split(" ")[0]);
	await data.finished;
	need(await control.reply(), [226, 250], command.split(" ")[0]);
	const bytes = data.bytes();
	if (bytes.length > maxBytes) throw new ConfigError("ftp response is larger than config.maxFileBytes");
	return bytes;
};

const withFtp = async <T>(
	config: Record<string, unknown>,
	run: (control: Control, host: string) => Promise<T>,
) => {
	const host = text(config, "host");
	if (!host) throw new ConfigError("config.host is required");
	const port = intOf(config, "port", 21);
	return withTimeout(
		(async () => {
			const mode = text(config, "tls") || "none";
			if (!["none", "explicit", "implicit"].includes(mode))
				throw new ConfigError("config.tls must be none, explicit or implicit");
			const control = await Control.open(host, port, {
				mode: mode as FtpTls["mode"],
				verify: config.verifyCertificate !== false && config.verifyCertificate !== "false",
				host,
			});
			try {
				need(await control.reply(), [220], "greeting");
				if (mode === "explicit") {
					need(await control.send("AUTH TLS"), [234], "AUTH TLS");
					await control.upgrade();
				}
				if (control.secure) {
					need(await control.send("PBSZ 0"), [200], "PBSZ");
					need(await control.send("PROT P"), [200], "PROT");
				}
				const user = await control.send(`USER ${text(config, "username") || "anonymous"}`);
				if (user.code === 331) {
					const password = typeof config.password === "string" ? config.password : "anonymous@";
					need(await control.send(`PASS ${password}`), [230], "login");
				} else need(user, [230], "login");
				need(await control.send("TYPE I"), [200], "TYPE");
				return await run(control, host);
			} finally {
				control.close();
			}
		})(),
		intOf(config, "timeoutMs", 60000),
		"ftp",
	);
};

const parseMlsd = (dir: string, textBody: string): Entry[] => {
	const out: Entry[] = [];
	for (const line of textBody.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const split = line.indexOf(" ");
		const facts = new Map(
			line
				.slice(0, split)
				.split(";")
				.filter(Boolean)
				.map((f) => {
					const eq = f.indexOf("=");
					return [f.slice(0, eq).toLowerCase(), f.slice(eq + 1)] as const;
				}),
		);
		const name = line.slice(split + 1);
		const type = facts.get("type");
		if (!type || type === "cdir" || type === "pdir" || name === "." || name === "..") continue;
		const path = dir === "" ? name : `${dir.replace(/\/$/, "")}/${name}`;
		if (type === "dir") out.push({ name, path, kind: "directory" });
		else {
			const mod = facts.get("modify");
			out.push({
				name,
				path,
				kind: "file",
				size: Number(facts.get("size") ?? 0),
				modifiedAt: mod
					? `${mod.slice(0, 4)}-${mod.slice(4, 6)}-${mod.slice(6, 8)}T${mod.slice(8, 10)}:${mod.slice(10, 12)}:${mod.slice(12, 14)}Z`
					: undefined,
			});
		}
	}
	return out;
};

const parseUnixList = (dir: string, textBody: string): Entry[] => {
	const out: Entry[] = [];
	for (const line of textBody.split(/\r?\n/)) {
		const m = line.match(/^([-dl])[rwxsStT-]{9}\s+\d+\s+\S+\s+\S+\s+(\d+)\s+(\w{3}\s+\d+\s+[\d:]+)\s+(.+)$/);
		if (!m) continue;
		const name = m[4];
		if (name === "." || name === "..") continue;
		const path = dir === "" ? name : `${dir.replace(/\/$/, "")}/${name}`;
		out.push(
			m[1] === "d"
				? { name, path, kind: "directory" }
				: { name, path, kind: "file", size: Number(m[2]), modifiedAt: m[3] },
		);
	}
	return out;
};

const listDir = async (control: Control, host: string, dir: string): Promise<Entry[]> => {
	const target = dir === "" ? "" : ` ${dir}`;
	const data = await openData(control, host);
	const start = await control.send(`MLSD${target}`);
	if (start.code === 500 || start.code === 502 || start.code === 501) {
		data.close();
		const fallback = await openData(control, host);
		const second = await control.send(`LIST${target}`);
		need(second, [125, 150], "LIST");
		await fallback.finished;
		need(await control.reply(), [226, 250], "LIST");
		return parseUnixList(dir, new TextDecoder().decode(fallback.bytes()));
	}
	need(start, [125, 150], "MLSD");
	await data.finished;
	need(await control.reply(), [226, 250], "MLSD");
	return parseMlsd(dir, new TextDecoder().decode(data.bytes()));
};

const walk = async (
	control: Control,
	host: string,
	dir: string,
	recursive: boolean,
	out: Entry[],
	depth: number,
) => {
	if (out.length > 100000) throw new ConfigError("too many files under this path");
	for (const entry of await listDir(control, host, dir)) {
		if (entry.kind === "directory") {
			if (recursive && depth < 8) await walk(control, host, entry.path, true, out, depth + 1);
			else if (!recursive) out.push(entry);
			continue;
		}
		out.push(entry);
	}
};

export const ftpKind = defineFiles({
	id: "ftp",
	name: "FTP",
	description:
		"read csv, json, parquet, avro and excel files from an ftp server, optionally over tls, optionally only new or changed files",
	category: "file-transfer",
	absolute: true,
	fields: [
		{ key: "host", label: "Host", required: true },
		{ key: "port", label: "Port", required: false, type: "number", default: 21 },
		{ key: "username", label: "Username", required: false, default: "anonymous" },
		{ key: "password", label: "Password", required: false, secret: true },
		{
			key: "tls",
			label: "TLS",
			required: false,
			type: "select",
			options: ["none", "explicit", "implicit"],
			default: "none",
			help: "explicit upgrades with AUTH TLS on the normal port, implicit connects over TLS, usually on port 990",
		},
		{
			key: "verifyCertificate",
			label: "Verify certificate",
			required: false,
			type: "boolean",
			default: true,
		},
	],
	ls: (config, dir, recursive) =>
		withFtp(config, async (control, host) => {
			const out: Entry[] = [];
			if (dir) {
				const size = await control.send(`SIZE ${dir}`);
				if (size.code === 213) {
					const name = dir.slice(dir.lastIndexOf("/") + 1);
					return [{ name, path: dir, kind: "file", size: Number(size.text.trim()) } as Entry];
				}
			}
			await walk(control, host, dir, recursive, out, 0);
			return out;
		}),
	fetch: (config, path) =>
		withFtp(config, (control, host) =>
			retrieve(control, host, `RETR ${path}`, intOf(config, "maxFileBytes", 67108864)),
		),
	probe: (config) =>
		withFtp(config, async (control, host) => {
			await listDir(control, host, text(config, "path"));
			return "connected";
		}),
});
