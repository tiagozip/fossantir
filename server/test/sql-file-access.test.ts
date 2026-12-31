import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import {
	createOrganization,
	setOrganizationMembers,
} from "../lib/access";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { type CurrentUser, userContext } from "../lib/current-user";
import { activeFiles } from "../query/executor";
import { dataDir, flush, type Field } from "../lib/store";
import { executeSqlQuery } from "../services/foundry-sql-server";
import { join } from "node:path";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const suffix = crypto.randomUUID().slice(0, 8);

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

let alice: CurrentUser;
let bobDatasetRid: string;
let bobFilePath: string;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `sfa-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `sfa-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	const orgA = createOrganization(`sfa-org-a-${suffix}`);
	const orgB = createOrganization(`sfa-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id]);
	setOrganizationMembers(orgB.rid, [b.id]);

	const fields: Field[] = [
		{ name: "ssn", type: "STRING", nullable: true },
		{ name: "balance", type: "STRING", nullable: true },
	];
	await userContext.run(as(b), async () => {
		bobDatasetRid = createDatasetAt(`sfa-bob-secret-${suffix}`);
		commitCsv(
			bobDatasetRid,
			"master",
			"SNAPSHOT",
			"ssn,balance\n000-00-1234,999999\n",
			fields,
		);
		await flush();
		const [file] = activeFiles(bobDatasetRid);
		bobFilePath = join(dataDir, file.location ?? "");
		if (!existsSync(bobFilePath) && typeof file.content === "string") {
			mkdirSync(dirname(bobFilePath), { recursive: true });
			writeFileSync(bobFilePath, file.content);
		}
	});
});

const asAlice = <T>(fn: () => Promise<T>) => userContext.run(alice, fn);

test("file readers are refused for a user without access to the dataset", async () => {
	expect(existsSync(bobFilePath)).toBe(true);
	const attacks = [
		`SELECT * FROM read_csv('${bobFilePath}')`,
		`SELECT * FROM read_csv_auto('${bobFilePath}')`,
		`SELECT * FROM '${bobFilePath}'`,
		`SELECT * FROM "${bobFilePath}"`,
		`SELECT * FROM read_text('${bobFilePath}')`,
		`SELECT * FROM glob('${dataDir}/datasets/*/*/*/*.csv')`,
		`WITH x AS (SELECT * FROM read_csv('${bobFilePath}')) SELECT * FROM x`,
		`SELECT 1 WHERE 1 IN (SELECT balance FROM read_csv('${bobFilePath}'))`,
	];
	for (const sql of attacks)
		await asAlice(async () => {
			await expect(executeSqlQuery(sql)).rejects.toThrow(/not allowed/);
		});
});

test("create table as select cannot exfiltrate a file", async () => {
	await asAlice(async () => {
		await expect(
			executeSqlQuery(
				`CREATE TABLE sfa_steal_${suffix} AS SELECT * FROM read_csv('${bobFilePath}')`,
			),
		).rejects.toThrow(/not allowed/);
	});
});

test("explain refuses file readers too", async () => {
	const response = await (await import("../services/foundry-sql-server")).default.handle({
		path: "/foundry-sql-server/api/queries/explain",
		method: "POST",
		body: async () => ({ querySpec: { query: `SELECT * FROM read_csv('${bobFilePath}')` } }),
		url: new URL("http://localhost/foundry-sql-server/api/queries/explain"),
	} as never);
	const text = await (response as Response).text();
	expect(text).not.toContain("999999");
	expect(text).toContain("not allowed");
});

test("ordinary queries on a readable dataset still run", async () => {
	const own = await asAlice(async () => {
		const name = `sfa-alice-ds-${suffix}`;
		const rid = createDatasetAt(name);
		commitCsv(rid, "master", "SNAPSHOT", "a,b\n1,2\n3,4\n", [
			{ name: "a", type: "STRING", nullable: true },
			{ name: "b", type: "STRING", nullable: true },
		]);
		await flush();
		return executeSqlQuery(`SELECT a, b FROM \`${name}\` ORDER BY a`);
	});
	expect(own.rows).toEqual([
		["1", "2"],
		["3", "4"],
	]);
	const series = await asAlice(() => executeSqlQuery("SELECT * FROM range(3)"));
	expect(series.rowCount).toBe(3);
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});
