import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { sanitizeSqlExpr } from "../lib/contour-expr";
import { type CurrentUser, userContext } from "../lib/current-user";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { dataDir, type Field, flush } from "../lib/store";
import { activeFiles, execute } from "../query/executor";
import { filter, scan } from "../query/plan";

const suffix = crypto.randomUUID().slice(0, 8);
const fields: Field[] = [{ name: "a", type: "STRING", nullable: true }];
const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});
let alice: CurrentUser;
let aliceRid: string;
let bobFile: string;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `csf-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `csf-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	setOrganizationMembers(createOrganization(`csf-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`csf-b-${suffix}`).rid, [b.id]);
	await userContext.run(as(b), async () => {
		const rid = createDatasetAt(`csf-bob-${suffix}`);
		commitCsv(rid, "master", "SNAPSHOT", "a\nbob-secret-77\n", fields);
		await flush();
		const [file] = activeFiles(rid);
		bobFile = join(dataDir, file.location ?? "");
		if (!existsSync(bobFile) && typeof file.content === "string") {
			mkdirSync(dirname(bobFile), { recursive: true });
			writeFileSync(bobFile, file.content);
		}
	});
	await userContext.run(alice, async () => {
		aliceRid = createDatasetAt(`csf-alice-${suffix}`);
		commitCsv(aliceRid, "master", "SNAPSHOT", "a\nx\n", fields);
		await flush();
	});
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("contour custom expressions cannot read other datasets' files", async () => {
	expect(existsSync(bobFile)).toBe(true);
	for (const expression of [
		`(SELECT count(*) FROM read_csv('${bobFile}')) > 0`,
		`(SELECT count(*) FROM '${bobFile}') > 0`,
		`$a IN (SELECT a FROM read_csv('${bobFile}'))`,
	]) {
		await userContext.run(alice, async () => {
			await expect(
				(async () =>
					execute(filter(scan(aliceRid), sanitizeSqlExpr(expression, fields, {}).expr)))(),
			).rejects.toThrow(/not allowed|may not/);
		});
	}
});

test("contour custom expressions cannot break out of their parentheses", async () => {
	for (const expression of [
		`1) FROM read_csv('${bobFile}') WHERE (1`,
		`1) UNION ALL SELECT * FROM read_csv('${bobFile}') --`,
	]) {
		await userContext.run(alice, async () => {
			await expect(
				(async () =>
					execute(filter(scan(aliceRid), sanitizeSqlExpr(expression, fields, {}).expr)))(),
			).rejects.toThrow(/single expression|not allowed|may not/);
		});
	}
});

test("contour custom expressions still evaluate", async () => {
	const { expr } = sanitizeSqlExpr(`$a = 'x'`, fields, {});
	const result = await userContext.run(alice, () => execute(filter(scan(aliceRid), expr)));
	expect(result.rows).toEqual([["x"]]);
});
