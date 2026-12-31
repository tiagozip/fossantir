import { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let admin = "";
let user = "";
let scratch = "";

const call = (token: string, path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		headers: {
			"content-type": "application/json",
			origin: server.origin,
			authorization: `Bearer ${token}`,
			...(init.headers ?? {}),
		},
	});

beforeAll(async () => {
	scratch = mkdtempSync(join(tmpdir(), "sec-flush-"));
	const dataRoot = join(scratch, "data");
	mkdirSync(dataRoot, { recursive: true });
	server = await startServer("fossantir_sec_path_flush", {
		FOSSANTIR_DATA_DIR: dataRoot,
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "admin password",
	});
	admin = (await login(server.origin, "admin", "admin password")).jwt;
	const created = await call(admin, "/fossantir/api/admin/users", {
		method: "POST",
		body: JSON.stringify({ username: "mallory", displayName: "Mallory", password: "mallory password 1" }),
	});
	expect(created.status).toBe(200);
	user = (await login(server.origin, "mallory", "mallory password 1")).jwt;
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

const makeDataset = async (token: string, name: string) => {
	const dataset = await (
		await call(token, "/foundry-catalog/api/catalog/datasets", { method: "POST", body: JSON.stringify({ name }) })
	).json();
	const rid = dataset.rid as string;
	const txn = await (
		await call(token, `/foundry-catalog/api/catalog/datasets/${rid}/transactions`, {
			method: "POST",
			body: JSON.stringify({ transactionType: "SNAPSHOT", branchId: "master" }),
		})
	).json();
	return { rid, txn: txn.rid as string };
};

const register = (token: string, rid: string, txn: string, paths: string[]) =>
	call(token, `/foundry-catalog/api/catalog/datasets/${rid}/transactions/${txn}/files/register`, {
		method: "POST",
		body: JSON.stringify({ files: paths.map((logicalPath) => ({ logicalPath, content: "x" })) }),
	});

const flushOk = async () => {
	const response = await call(admin, "/fossantir/api/health-detail");
	const text = await response.text();
	return text;
};

test("a user cannot wedge the store flush with file paths that map onto directories", async () => {
	const victim = await makeDataset(admin, "victim");
	await register(admin, victim.rid, victim.txn, ["before.csv"]);
	const mine = await makeDataset(user, "mine");
	await register(user, mine.rid, mine.txn, ["..", "a", "a/b", "."]);
	await Bun.sleep(1500);
	const later = await makeDataset(admin, "after-attack");
	await register(admin, later.rid, later.txn, ["after.csv"]);
	await Bun.sleep(1500);
	const health = await flushOk();
	expect(health).not.toMatch(/"flush[^}]*"ok":false/);
	const db = new SQL(server.pg);
	const [row] = await db`select count(*)::int as n from files where path in ('before.csv', 'after.csv')`;
	await db.close();
	expect(row.n).toBe(2);
});
