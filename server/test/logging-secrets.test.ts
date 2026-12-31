import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { cookiesOf } from "./auth-server";
import { capToken } from "../../scripts/cap-token.cjs";

const base = process.env.FOSSANTIR_PG ?? "postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test";
const database = `fossantir_logsecrets_${crypto.randomUUID().slice(0, 8)}`;
const pg = base.replace(/\/[^/]+$/, `/${database}`);
const password = `pw-${crypto.randomUUID()}`;
let origin = "";
let server: ReturnType<typeof Bun.spawn>;
const output: string[] = [];

const drain = async (stream: ReadableStream<Uint8Array>) => {
	const decoder = new TextDecoder();
	for await (const chunk of stream) output.push(decoder.decode(chunk));
};

beforeAll(async () => {
	const admin = new SQL(base);
	await admin.unsafe(`create database ${database}`);
	await admin.close();
	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = probe.port;
	probe.stop(true);
	origin = `http://localhost:${port}`;
	server = Bun.spawn(["bun", "run", "server/index.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: {
			...process.env,
			PORT: String(port),
			FOSSANTIR_FETCH_HOST: "",
			FOSSANTIR_SOURCES: "0",
			FOSSANTIR_PG: pg,
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: password,
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	void drain(server.stdout as ReadableStream<Uint8Array>);
	void drain(server.stderr as ReadableStream<Uint8Array>);
	for (let attempt = 0; attempt < 900; attempt++) {
		const ok = await fetch(`${origin}/login/methods`).then(
			(r) => r.ok,
			() => false,
		);
		if (ok) break;
		await Bun.sleep(100);
	}
}, 180_000);

afterAll(async () => {
	server?.kill();
	await server?.exited;
	const admin = new SQL(base);
	await admin.unsafe(`drop database if exists ${database} with (force)`);
	await admin.close();
});

test("passwords, session cookies and tokens never reach logs or audit rows", async () => {
	const wrong = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username: "admin", password: `${password}-wrong` }),
	});
	expect(wrong.status).toBe(401);
	const login = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username: "admin", password }),
	});
	expect(login.ok).toBe(true);
	const cookies = cookiesOf(login);
	const session = cookies.FOSSANTIR_SESSION as string;
	const jwt = cookies.PALANTIR_TOKEN as string;
	expect(session.length).toBeGreaterThan(10);
	const cookie = `FOSSANTIR_SESSION=${session}`;
	await fetch(`${origin}/multipass/api/users/current`, { headers: { cookie } });
	await fetch(`${origin}/multipass/api/users/current`, { headers: { authorization: `Bearer ${jwt}` } });
	await fetch(`${origin}/multipass/api/users/current`, { headers: { authorization: "Bearer not-a-real-token-xyz" } });
	await fetch(`${origin}/fossantir/api/organizations`, {
		method: "POST",
		headers: { cookie, origin, "content-type": "application/json" },
		body: JSON.stringify({ name: "logs", password, token: jwt }),
	});
	await Bun.sleep(500);
	const db = new SQL(pg);
	const rows = await db`select * from audit_log`;
	await db.close();
	const audit = JSON.stringify(rows);
	const logs = output.join("");
	expect(rows.length).toBeGreaterThan(0);
	for (const secret of [password, session, jwt, "not-a-real-token-xyz"]) {
		expect(logs.includes(secret)).toBe(false);
		expect(audit.includes(secret)).toBe(false);
	}
}, 180_000);
