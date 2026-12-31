import { promises as dns } from "node:dns";
import net, { type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import {
	createHash,
	createHmac,
	pbkdf2Sync,
	randomBytes,
	timingSafeEqual,
} from "node:crypto";
import {
	type BsonValue,
	Decimal128,
	decode,
	encode,
	Int64,
	ObjectId,
} from "./bson";
import {
	type Column,
	ConfigError,
	defineFamily,
	type Entry,
	type FamilyKind,
	flag,
	flatten,
	intOf,
	plain,
	text,
	withTimeout,
} from "./core";
import type { Row } from "../connectors";
import { publicAddress } from "../egress";

type Doc = { [key: string]: BsonValue };


export const scramSha256 = (input: {
	username: string;
	password: string;
	clientNonce: string;
	serverFirst: string;
	algorithm?: "sha256" | "sha1";
}) => {
	const algo = input.algorithm ?? "sha256";
	const hash = (v: Buffer | string) => createHash(algo).update(v).digest();
	const hmac = (k: Buffer, v: string) => createHmac(algo, k).update(v).digest();
	const parts = Object.fromEntries(
		input.serverFirst.split(",").map((p) => [p[0], p.slice(2)]),
	);
	if (!parts.r?.startsWith(input.clientNonce))
		throw new Error("server nonce does not extend the client nonce");
	const salt = Buffer.from(parts.s, "base64");
	const iterations = Number(parts.i);
	if (!Number.isInteger(iterations) || iterations < 1 || iterations > 1_000_000)
		throw new Error("invalid scram iteration count");
	const secret =
		algo === "sha1"
			? createHash("md5")
					.update(`${input.username}:mongo:${input.password}`)
					.digest("hex")
			: input.password;
	const salted = pbkdf2Sync(secret, salt, iterations, algo === "sha1" ? 20 : 32, algo);
	const clientKey = hmac(salted, "Client Key");
	const bare = `n=${input.username.replace(/=/g, "=3D").replace(/,/g, "=2C")},r=${input.clientNonce}`;
	const withoutProof = `c=biws,r=${parts.r}`;
	const authMessage = `${bare},${input.serverFirst},${withoutProof}`;
	const signature = hmac(hash(clientKey), authMessage);
	const proof = Buffer.from(clientKey.map((b, i) => b ^ signature[i]));
	const serverSignature = hmac(hmac(salted, "Server Key"), authMessage);
	return {
		clientFinal: `${withoutProof},p=${proof.toString("base64")}`,
		serverSignature: serverSignature.toString("base64"),
	};
};

class MongoConnection {
	private chunks: Buffer[] = [];
	private waiting?: () => void;
	private closed = false;
	private requestId = 1;
	private socket!: Socket;

	static async open(host: string, port: number, tls: boolean, verify = true) {
		const conn = new MongoConnection();
		const address = await publicAddress(host);
		const socket = await new Promise<Socket>((resolve, reject) => {
			const s = tls
				? tlsConnect({
						host: address,
						port,
						servername: net.isIP(host) ? undefined : host,
						rejectUnauthorized: verify,
					})
				: net.connect({ host: address, port });
			s.once(tls ? "secureConnect" : "connect", () => resolve(s));
			s.once("error", reject);
		});
		socket.on("data", (chunk) => {
			conn.chunks.push(Buffer.from(chunk));
			conn.waiting?.();
		});
		const stop = () => {
			conn.closed = true;
			conn.waiting?.();
		};
		socket.on("close", stop);
		socket.on("error", stop);
		conn.socket = socket;
		return conn;
	}

	private async take(n: number): Promise<Buffer> {
		while (Buffer.concat(this.chunks).length < n) {
			if (this.closed) throw new Error("mongodb connection closed");
			await new Promise<void>((resolve) => {
				this.waiting = resolve;
			});
		}
		const all = Buffer.concat(this.chunks);
		this.chunks = all.length > n ? [all.subarray(n)] : [];
		return all.subarray(0, n);
	}

	async command(db: string, command: Doc): Promise<Doc> {
		const body = encode({ ...command, $db: db, $readPreference: { mode: "primaryPreferred" } });
		const header = Buffer.alloc(16 + 4 + 1);
		header.writeInt32LE(header.length + body.length, 0);
		header.writeInt32LE(this.requestId++, 4);
		header.writeInt32LE(0, 8);
		header.writeInt32LE(2013, 12);
		header.writeUInt32LE(0, 16);
		header[20] = 0;
		this.socket.write(Buffer.concat([header, body]));
		const head = await this.take(16);
		const length = head.readInt32LE(0);
		if (length < 21 || length > 48 * 1024 * 1024) throw new Error("invalid mongodb reply size");
		const rest = await this.take(length - 16);
		if (head.readInt32LE(12) !== 2013) throw new Error("unexpected mongodb opcode");
		const section = rest[4];
		if (section !== 0) throw new Error("unsupported mongodb reply section");
		const reply = decode(rest, 5);
		if (reply.ok !== 1 && reply.ok !== 1.0) {
			const message = typeof reply.errmsg === "string" ? reply.errmsg : "command failed";
			throw new Error(`mongodb ${String(reply.codeName ?? "error")}: ${message}`);
		}
		return reply;
	}

	close() {
		try {
			this.socket.end();
		} catch {}
	}
}

type MongoTarget = {
	host: string;
	port: number;
	database: string;
	username: string;
	password: string;
	authSource: string;
	tls: boolean;
	verify: boolean;
	mechanism: "SCRAM-SHA-256" | "SCRAM-SHA-1";
};

export const dnsResolver = {
	srv: (name: string) => dns.resolveSrv(name),
	txt: (name: string) => dns.resolveTxt(name),
};

const verifyOf = (config: Record<string, unknown>, url?: URL) =>
	config.verifyCertificate !== false &&
	config.verifyCertificate !== "false" &&
	url?.searchParams.get("tlsAllowInvalidCertificates") !== "true";

const resolveSrv = async (uri: string): Promise<string> => {
	const url = new URL(uri.replace("mongodb+srv://", "mongodb://"));
	if (url.port) throw new ConfigError("a mongodb+srv url cannot have a port");
	const records = await dnsResolver.srv(`_mongodb._tcp.${url.hostname}`).catch(() => []);
	if (records.length === 0) throw new ConfigError(`no srv records for ${url.hostname}`);
	const domain = url.hostname.split(".").slice(1).join(".");
	const ok = records.filter((r) => r.name === domain || r.name.endsWith(`.${domain}`));
	if (ok.length === 0) throw new ConfigError("srv target is outside the url domain");
	ok.sort((a, b) => a.priority - b.priority || b.weight - a.weight);
	const txt = await dnsResolver.txt(url.hostname).catch(() => []);
	const params = new URLSearchParams(txt.flat().join("&"));
	for (const key of params.keys())
		if (!["authSource", "replicaSet", "loadBalanced"].includes(key))
			throw new ConfigError(`txt record option ${key} is not allowed`);
	for (const [k, v] of params) if (!url.searchParams.has(k)) url.searchParams.set(k, v);
	if (!url.searchParams.has("tls")) url.searchParams.set("tls", "true");
	url.hostname = ok[0].name;
	url.port = String(ok[0].port);
	return url.toString();
};

const targetFrom = async (config: Record<string, unknown>): Promise<MongoTarget> => {
	let uri = text(config, "connectionString");
	if (uri.startsWith("mongodb+srv://")) uri = await resolveSrv(uri);
	if (uri) {
		let url: URL;
		try {
			url = new URL(uri);
		} catch {
			throw new ConfigError("config.connectionString is not a valid mongodb url");
		}
		if (url.protocol !== "mongodb:")
			throw new ConfigError("config.connectionString must start with mongodb://");
		const database = decodeURIComponent(url.pathname.replace(/^\//, "")) || text(config, "database");
		return {
			host: url.hostname,
			port: Number(url.port || 27017),
			database,
			username: decodeURIComponent(url.username),
			password: decodeURIComponent(url.password),
			authSource: url.searchParams.get("authSource") ?? (database || "admin"),
			tls: url.searchParams.get("tls") === "true" || flag(config, "tls"),
			verify: verifyOf(config, url),
			mechanism: url.searchParams.get("authMechanism") === "SCRAM-SHA-1" ? "SCRAM-SHA-1" : "SCRAM-SHA-256",
		};
	}
	const host = text(config, "host");
	if (!host) throw new ConfigError("set config.connectionString or config.host");
	const database = text(config, "database");
	return {
		host,
		port: intOf(config, "port", 27017),
		database,
		username: text(config, "username"),
		password: typeof config.password === "string" ? config.password : "",
		authSource: text(config, "authSource") || database || "admin",
		tls: flag(config, "tls"),
		verify: verifyOf(config),
		mechanism: text(config, "authMechanism") === "SCRAM-SHA-1" ? "SCRAM-SHA-1" : "SCRAM-SHA-256",
	};
};

const authenticate = async (conn: MongoConnection, t: MongoTarget) => {
	const clientNonce = randomBytes(18).toString("base64");
	const algorithm = t.mechanism === "SCRAM-SHA-1" ? "sha1" : "sha256";
	const bare = `n=${t.username.replace(/=/g, "=3D").replace(/,/g, "=2C")},r=${clientNonce}`;
	const first = await conn.command(t.authSource, {
		saslStart: 1,
		mechanism: t.mechanism,
		payload: Buffer.from(`n,,${bare}`),
		options: { skipEmptyExchange: true },
	});
	const serverFirst = Buffer.from(first.payload as Uint8Array).toString();
	const { clientFinal, serverSignature } = scramSha256({
		username: t.username,
		password: t.password,
		clientNonce,
		serverFirst,
		algorithm,
	});
	const second = await conn.command(t.authSource, {
		saslContinue: 1,
		conversationId: first.conversationId as BsonValue,
		payload: Buffer.from(clientFinal),
	});
	const serverFinal = Buffer.from(second.payload as Uint8Array).toString();
	const expected = Buffer.from(`v=${serverSignature}`);
	const actual = Buffer.from(serverFinal);
	if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
		throw new Error("mongodb server signature mismatch");
	if (second.done !== true)
		await conn.command(t.authSource, {
			saslContinue: 1,
			conversationId: first.conversationId as BsonValue,
			payload: new Uint8Array(0),
		});
};

const withMongo = async <T>(
	config: Record<string, unknown>,
	run: (conn: MongoConnection, t: MongoTarget) => Promise<T>,
) => {
	const t = await targetFrom(config);
	if (!t.database) throw new ConfigError("config.database is required");
	return withTimeout(
		(async () => {
			const conn = await MongoConnection.open(t.host, t.port, t.tls, t.verify);
			try {
				await conn.command("admin", { isMaster: 1 });
				if (t.username) await authenticate(conn, t);
				return await run(conn, t);
			} finally {
				conn.close();
			}
		})(),
		intOf(config, "timeoutMs", 60000),
		"mongodb",
	);
};

const blocked = new Set(["$where", "$function", "$accumulator", "$out", "$merge"]);

const revive = (value: unknown): BsonValue => {
	if (value === null || typeof value !== "object") return value as BsonValue;
	if (Array.isArray(value)) return value.map(revive);
	const obj = value as Record<string, unknown>;
	const keys = Object.keys(obj);
	if (keys.length === 1 && keys[0] === "$oid") return new ObjectId(String(obj.$oid));
	if (keys.length === 1 && keys[0] === "$date") return new Date(String(obj.$date));
	const out: Doc = {};
	for (const [k, v] of Object.entries(obj)) {
		if (blocked.has(k)) throw new ConfigError(`${k} is not allowed in a filter`);
		out[k] = revive(v);
	}
	return out;
};

const filterOf = (config: Record<string, unknown>): Doc => {
	const raw = config.filter;
	if (raw === undefined || raw === null || raw === "") return {};
	const parsed =
		typeof raw === "string"
			? (() => {
					try {
						return JSON.parse(raw);
					} catch {
						throw new ConfigError("config.filter must be valid json");
					}
				})()
			: raw;
	if (typeof parsed !== "object" || Array.isArray(parsed) || parsed === null)
		throw new ConfigError("config.filter must be a json object");
	return revive(parsed) as Doc;
};

const unrevive = (v: BsonValue): unknown => {
	if (v instanceof ObjectId) return { $oid: v.hex };
	if (v instanceof Date) return { $date: v.toISOString() };
	if (v instanceof Int64) return Number(v.value);
	return v;
};

const rowOf = (doc: Doc): Row => {
	const simple = (v: BsonValue): unknown => {
		if (v instanceof ObjectId) return v.hex;
		if (v instanceof Decimal128) return Number(v.toString());
		if (v instanceof Int64) return v.value.toString();
		if (v instanceof Uint8Array) return Buffer.from(v).toString("hex");
		if (Array.isArray(v)) return JSON.stringify(v.map(simple));
		if (v !== null && typeof v === "object" && !(v instanceof Date))
			return Object.fromEntries(
				Object.entries(v as Doc).map(([k, x]) => [k, simple(x)]),
			);
		return v;
	};
	const flat = flatten(simple(doc as unknown as BsonValue));
	return Object.fromEntries(
		Object.entries(flat).map(([k, v]) => [k, plain(v)]),
	) as Row;
};

type MongoState = { value: unknown; rows: Row[] };

const find = async (
	conn: MongoConnection,
	db: string,
	collection: string,
	filter: Doc,
	sort: Doc | undefined,
	limit: number,
) => {
	const out: Doc[] = [];
	const first = await conn.command(db, {
		find: collection,
		filter,
		...(sort ? { sort } : {}),
		limit,
		batchSize: Math.min(limit, 1000),
	});
	let cursor = first.cursor as Doc;
	out.push(...(cursor.firstBatch as Doc[]));
	while (out.length < limit && cursor.id !== 0 && cursor.id !== undefined) {
		const idValue = cursor.id;
		const id = idValue instanceof Int64 ? idValue.value : BigInt(idValue as number);
		if (id === 0n) break;
		const more = await conn.command(db, {
			getMore: new Int64(id),
			collection,
			batchSize: Math.min(limit - out.length, 1000),
		});
		cursor = more.cursor as Doc;
		out.push(...(cursor.nextBatch as Doc[]));
	}
	return out.slice(0, limit);
};

const columnOf = (name: string, values: unknown[]): Column => {
	const present = values.filter((v) => v !== null && v !== undefined);
	const nullable = present.length < values.length;
	let type = "STRING";
	if (present.length > 0) {
		if (present.every((v) => v instanceof Date)) type = "TIMESTAMP";
		else if (present.every((v) => typeof v === "boolean")) type = "BOOLEAN";
		else if (present.every((v) => typeof v === "number" && Number.isInteger(v))) type = "LONG";
		else if (present.every((v) => typeof v === "number")) type = "DOUBLE";
		else if (present.every((v) => v instanceof Decimal128)) type = "DOUBLE";
	}
	return { name, nativeType: type.toLowerCase(), type, nullable };
};

export const mongoKind: FamilyKind = {
	id: "mongodb",
	name: "MongoDB",
	description:
		"read a collection from mongodb over the wire protocol with scram authentication, optionally only documents past an increasing field",
	category: "document",
	configFields: [
		{
			key: "connectionString",
			label: "Connection string",
			required: false,
			secret: true,
			help: "mongodb://user:password@host:27017/db?authSource=admin, or a mongodb+srv:// url",
		},
		{ key: "host", label: "Host", required: false },
		{ key: "port", label: "Port", required: false, type: "number", default: 27017 },
		{ key: "database", label: "Database", required: false },
		{ key: "username", label: "Username", required: false },
		{ key: "password", label: "Password", required: false, secret: true },
		{ key: "authSource", label: "Auth database", required: false },
		{
			key: "authMechanism",
			label: "Auth mechanism",
			required: false,
			type: "select",
			options: ["SCRAM-SHA-256", "SCRAM-SHA-1"],
			default: "SCRAM-SHA-256",
		},
		{ key: "tls", label: "Use TLS", required: false, type: "boolean" },
		{
			key: "verifyCertificate",
			label: "Verify certificate",
			required: false,
			type: "boolean",
			default: true,
		},
		{ key: "collection", label: "Collection", required: false },
		{
			key: "filter",
			label: "Filter",
			required: false,
			type: "json",
			help: "A find filter. {\"$oid\": \"...\"} and {\"$date\": \"...\"} are converted to bson.",
		},
		{
			key: "incrementalColumn",
			label: "Incremental field",
			required: false,
			help: "A strictly increasing field such as _id.",
		},
		{ key: "rowLimit", label: "Row limit", required: false, type: "number", default: 100000 },
	],
	incremental: (config) => text(config, "incrementalColumn") !== "",
	test: (config) =>
		withMongo(config, async (conn, t) => {
			await conn.command(t.database, { listCollections: 1, nameOnly: true });
			return "connected";
		}),
	explore: (config) =>
		withMongo(config, async (conn, t) => {
			const reply = await conn.command(t.database, {
				listCollections: 1,
				nameOnly: true,
			});
			const batch = (reply.cursor as Doc).firstBatch as Doc[];
			return batch
				.map(
					(c): Entry => ({
						name: String(c.name),
						path: String(c.name),
						kind: c.type === "view" ? "view" : "collection",
					}),
				)
				.sort((a, b) => a.name.localeCompare(b.name));
		}),
	infer: (config, target) =>
		withMongo(config, async (conn, t) => {
			const name = target.collection ?? target.table ?? text(config, "collection");
			if (!name) throw new ConfigError("target needs a collection");
			const docs = await find(conn, t.database, name, filterOf(config), undefined, 100);
			const names: string[] = [];
			const values = new Map<string, unknown[]>();
			const flatDocs = docs.map((d) => {
				const out: Record<string, unknown> = {};
				const walk = (v: unknown, prefix: string) => {
					if (v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof ObjectId) && !(v instanceof Decimal128) && !(v instanceof Int64) && !(v instanceof Uint8Array)) {
						for (const [k, x] of Object.entries(v as Doc)) walk(x, prefix ? `${prefix}_${k}` : k);
						return;
					}
					out[prefix] = v;
				};
				walk(d, "");
				return out;
			});
			for (const d of flatDocs)
				for (const k of Object.keys(d)) if (!values.has(k)) {
					names.push(k);
					values.set(k, []);
				}
			return names.map((n) => columnOf(n, flatDocs.map((d) => d[n] ?? null)));
		}),
	read: (config, input) =>
		withMongo(config, async (conn, t) => {
			const collection = text(config, "collection") || text(config, "table");
			if (!collection) throw new ConfigError("config.collection is required");
			const filter = filterOf(config);
			const field = text(config, "incrementalColumn");
			if (!field || !input.incremental) {
				const docs = await find(conn, t.database, collection, filter, undefined, input.limit);
				return { rows: docs.map(rowOf), cursor: null };
			}
			const state = (input.cursor as MongoState | null) ?? { value: null, rows: [] };
			const room = input.limit - state.rows.length;
			if (room <= 0) return { rows: state.rows, cursor: state };
			const past =
				state.value === null ? filter : { $and: [filter, { [field]: { $gt: revive(state.value) } }] };
			const docs = await find(conn, t.database, collection, past, { [field]: 1 }, room);
			if (docs.length === 0) return { rows: state.rows, cursor: state };
			const last = docs[docs.length - 1][field];
			if (last === undefined || last === null)
				throw new ConfigError(`incremental field ${field} is missing from a document`);
			const rows = [...state.rows, ...docs.map(rowOf)];
			return { rows, cursor: { value: unrevive(last), rows } satisfies MongoState };
		}),
};

defineFamily(mongoKind);
