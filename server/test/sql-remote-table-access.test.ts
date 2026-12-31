import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { registerVirtualDataset } from "../lib/sources";
import { type Connection, connections, dataDir, resources } from "../lib/store";
import sqlServer, { executeSqlQuery } from "../services/foundry-sql-server";

const suffix = crypto.randomUUID().slice(0, 8);
const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});
let alice: CurrentUser;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const tagsName = `srt_tags_${suffix}`;
const secretName = `srt_bob_payroll_${suffix}`;

const folder = (rid: string, createdBy: string) => {
	const stamp = new Date().toISOString();
	resources.push({
		rid,
		name: rid.split(".").pop() as string,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy,
		createdAt: stamp,
		updatedAt: stamp,
	});
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `srt-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `srt-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	setOrganizationMembers(createOrganization(`srt-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`srt-b-${suffix}`).rid, [b.id]);
	const projectA = `ri.compass.main.folder.srt-a-${suffix}`;
	const projectB = `ri.compass.main.folder.srt-b-${suffix}`;
	folder(projectA, a.id);
	folder(projectB, b.id);
	const dir = join(dataDir, "sqlite-tests");
	mkdirSync(dir, { recursive: true });
	const path = join(dir, `srt-${suffix}.sqlite`);
	const db = new Database(path);
	db.run("create table tags (id integer, tag text)");
	db.run("insert into tags values (1, 'fast')");
	db.run("create table payroll (name text, salary integer)");
	db.run("insert into payroll values ('bob', 987654)");
	db.close();
	const connection: Connection = {
		rid: `ri.magritte..source.srt-${suffix}`,
		name: `srt ${suffix}`,
		type: "sqlite",
		config: { path },
		secretRef: null,
	};
	connections.push(connection);
	await registerVirtualDataset({
		connection,
		table: "main.tags",
		datasetRid: `ri.foundry.main.dataset.srt-tags-${suffix}`,
		name: tagsName,
		parent: projectA,
	});
	await registerVirtualDataset({
		connection,
		table: "main.payroll",
		datasetRid: `ri.foundry.main.dataset.srt-payroll-${suffix}`,
		name: secretName,
		parent: projectB,
	});
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("alice can query her own virtual dataset", async () => {
	const result = await userContext.run(alice, () =>
		executeSqlQuery(`SELECT id, tag FROM ${tagsName}`),
	);
	expect(result.rows).toEqual([[1, "fast"]]);
});

test("alice cannot read bob's dataset through its dataset name", async () => {
	await userContext.run(alice, async () => {
		await expect(executeSqlQuery(`SELECT * FROM ${secretName}`)).rejects.toThrow();
	});
});

test("alice cannot reach other tables on the same connection by raw table name", async () => {
	for (const sql of [
		`SELECT t.tag, p.salary FROM ${tagsName} t, payroll p`,
		`SELECT * FROM ${tagsName} UNION ALL SELECT name, salary FROM main.payroll`,
		`SELECT (SELECT salary FROM payroll) AS s FROM ${tagsName}`,
		`SELECT name FROM ${tagsName}, sqlite_master`,
	]) {
		const outcome = await userContext.run(alice, () =>
			executeSqlQuery(sql).then(
				(r) => JSON.stringify(r.rows),
				(e: Error) => `error: ${e.message}`,
			),
		);
		expect(outcome).not.toContain("987654");
		expect(outcome).toMatch(/^error: /);
	}
});

test("explain on a remote connection refuses unresolved tables", async () => {
	const url = new URL("http://localhost/foundry-sql-server/api/queries/explain");
	const response = await userContext.run(alice, () =>
		sqlServer.handle({
			req: new Request(url, { method: "POST" }),
			url,
			path: url.pathname,
			method: "POST",
			body: async () => ({
				query: `SELECT * FROM ${tagsName}, payroll`,
			}),
		} as never),
	);
	const body = await (response as Response).json();
	expect(body.message).toContain("not a dataset you can read");
});

test("show tables hides datasets the caller cannot read", async () => {
	const result = await userContext.run(alice, () => executeSqlQuery("SHOW TABLES"));
	const names = result.rows.map((row) => row[1]);
	expect(names).toContain(tagsName);
	expect(names).not.toContain(secretName);
});

test("describe and show columns refuse an unreadable dataset", async () => {
	for (const sql of [`DESCRIBE ${secretName}`, `SHOW COLUMNS IN ${secretName}`])
		await userContext.run(alice, async () => {
			await expect(executeSqlQuery(sql)).rejects.toThrow();
		});
});

test("remote queries cannot use table functions", async () => {
	for (const sql of [
		`SELECT * FROM url('http://127.0.0.1:9/x', CSV, 'a String')`,
		`SELECT * FROM ${tagsName}, file('/etc/passwd', CSV, 'a String')`,
	])
		await userContext.run(alice, async () => {
			await expect(executeSqlQuery(sql)).rejects.toThrow(/not allowed/);
		});
});
