import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { type BsonValue, decode, encode, Int64, ObjectId } from "../lib/family/bson";

type Doc = { [key: string]: BsonValue };

export type MongoServer = {
	port: number;
	collections: Map<string, Doc[]>;
	commands: string[];
	stop: () => void;
};

type ConnState = {
	buffer: Buffer;
	authed: boolean;
	scram?: { nonce: string; first: string; bare: string; salted: Buffer };
	cursors: Map<bigint, Doc[]>;
};

const compare = (a: BsonValue, b: BsonValue) => {
	const key = (v: BsonValue) =>
		v instanceof ObjectId ? v.hex : v instanceof Date ? v.getTime() : v instanceof Int64 ? Number(v.value) : v;
	const x = key(a) as string | number;
	const y = key(b) as string | number;
	return x < y ? -1 : x > y ? 1 : 0;
};

const matches = (doc: Doc, filter: Doc): boolean =>
	Object.entries(filter).every(([k, cond]) => {
		if (k === "$and") return (cond as Doc[]).every((f) => matches(doc, f));
		if (cond !== null && typeof cond === "object" && !(cond instanceof ObjectId) && !(cond instanceof Date) && !Array.isArray(cond)) {
			const ops = cond as Doc;
			if ("$gt" in ops) return compare(doc[k], ops.$gt) > 0;
			if ("$gte" in ops) return compare(doc[k], ops.$gte) >= 0;
		}
		return compare(doc[k], cond) === 0;
	});

export const fakeMongo = (
	collections: Map<string, Doc[]>,
	opts: { user?: string; password?: string; mechanism?: "sha256" | "sha1" } = {},
): MongoServer => {
	const commands: string[] = [];
	const algo = opts.mechanism ?? "sha256";
	const nextCursor = { id: 1000000000000000007n };

	const handle = (state: ConnState, cmd: Doc): Doc => {
		const name = Object.keys(cmd)[0];
		commands.push(name);
		const fail = (errmsg: string, codeName: string): Doc => ({ ok: 0, errmsg, codeName, code: 18 });
		if (name === "isMaster" || name === "ismaster" || name === "hello") return { ismaster: true, maxWireVersion: 17, ok: 1 };
		if (name === "saslStart") {
			const payload = Buffer.from(cmd.payload as Uint8Array).toString();
			const bare = payload.replace(/^n,,/, "");
			const user = bare.match(/n=([^,]+)/)?.[1];
			if (user !== opts.user) return fail("Authentication failed.", "AuthenticationFailed");
			const cnonce = bare.match(/r=(.+)$/)?.[1] ?? "";
			const nonce = cnonce + randomBytes(9).toString("base64");
			const salt = randomBytes(16);
			const secret = algo === "sha1" ? createHash("md5").update(`${opts.user}:mongo:${opts.password}`).digest("hex") : (opts.password as string);
			const salted = pbkdf2Sync(secret, salt, 4096, algo === "sha1" ? 20 : 32, algo);
			const first = `r=${nonce},s=${salt.toString("base64")},i=4096`;
			state.scram = { nonce, first, bare, salted };
			return { conversationId: 1, done: false, payload: Buffer.from(first), ok: 1 };
		}
		if (name === "saslContinue") {
			const s = state.scram;
			if (!s) return fail("no conversation", "AuthenticationFailed");
			const payload = Buffer.from(cmd.payload as Uint8Array).toString();
			if (payload === "") return { conversationId: 1, done: true, payload: new Uint8Array(0), ok: 1 };
			const proof = Buffer.from(payload.match(/,p=(.+)$/)?.[1] ?? "", "base64");
			const withoutProof = payload.replace(/,p=.+$/, "");
			const authMessage = `${s.bare},${s.first},${withoutProof}`;
			const h = (k: Buffer, v: string) => createHmac(algo, k).update(v).digest();
			const clientKey = h(s.salted, "Client Key");
			const stored = createHash(algo).update(clientKey).digest();
			const signature = h(stored, authMessage);
			const recovered = Buffer.from(proof.map((b, i) => b ^ signature[i]));
			if (!createHash(algo).update(recovered).digest().equals(stored))
				return fail("Authentication failed.", "AuthenticationFailed");
			state.authed = true;
			const serverSig = h(h(s.salted, "Server Key"), authMessage).toString("base64");
			return { conversationId: 1, done: true, payload: Buffer.from(`v=${serverSig}`), ok: 1 };
		}
		if (opts.user && !state.authed) return { ok: 0, errmsg: "command requires authentication", codeName: "Unauthorized", code: 13 };
		if (name === "listCollections")
			return {
				cursor: { id: new Int64(0n), ns: "x.$cmd.listCollections", firstBatch: [...collections.keys()].map((n) => ({ name: n, type: "collection" })) },
				ok: 1,
			};
		if (name === "find") {
			const docs = [...(collections.get(String(cmd.find)) ?? [])].filter((d) => matches(d, (cmd.filter as Doc) ?? {}));
			const sort = cmd.sort as Doc | undefined;
			if (sort) {
				const [field, dir] = Object.entries(sort)[0];
				docs.sort((a, b) => compare(a[field], b[field]) * (dir === -1 ? -1 : 1));
			}
			const limited = docs.slice(0, Number(cmd.limit) || docs.length);
			const batch = Number(cmd.batchSize) || limited.length;
			const firstBatch = limited.slice(0, batch);
			const rest = limited.slice(batch);
			let id = 0n;
			if (rest.length) {
				id = nextCursor.id++;
				state.cursors.set(id, rest);
			}
			return { cursor: { id: new Int64(id), ns: "x.c", firstBatch }, ok: 1 };
		}
		if (name === "getMore") {
			const id = (cmd.getMore as Int64).value;
			const rest = state.cursors.get(id) ?? [];
			const batch = Number(cmd.batchSize) || rest.length;
			const nextBatch = rest.slice(0, batch);
			const remaining = rest.slice(batch);
			if (remaining.length) state.cursors.set(id, remaining);
			else state.cursors.delete(id);
			return { cursor: { id: new Int64(remaining.length ? id : 0n), ns: "x.c", nextBatch }, ok: 1 };
		}
		return { ok: 0, errmsg: `no such command: '${name}'`, codeName: "CommandNotFound", code: 59 };
	};

	const server = Bun.listen<ConnState>({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			open: (socket) => {
				socket.data = { buffer: Buffer.alloc(0), authed: false, cursors: new Map() };
			},
			data: (socket, chunk) => {
				const state = socket.data;
				state.buffer = Buffer.concat([state.buffer, Buffer.from(chunk)]);
				while (state.buffer.length >= 4) {
					const length = state.buffer.readInt32LE(0);
					if (state.buffer.length < length) break;
					const msg = state.buffer.subarray(0, length);
					state.buffer = state.buffer.subarray(length);
					const requestId = msg.readInt32LE(4);
					const cmd = decode(msg, 21);
					const reply = encode(handle(state, cmd));
					const header = Buffer.alloc(21);
					header.writeInt32LE(21 + reply.length, 0);
					header.writeInt32LE(1, 4);
					header.writeInt32LE(requestId, 8);
					header.writeInt32LE(2013, 12);
					socket.write(Buffer.concat([header, reply]));
				}
			},
		},
	});
	return { port: server.port, collections, commands, stop: () => server.stop(true) };
};
