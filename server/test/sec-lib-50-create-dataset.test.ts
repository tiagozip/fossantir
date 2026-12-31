import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { executeSqlQuery } from "../services/foundry-sql-server";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.sc-a-${suffix}`;
const projectB = `ri.compass.main.folder.sc-b-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const folder = (rid: string, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy, createdAt: now, updatedAt: now } as Resource);
};

let alice: CurrentUser;
let bob: CurrentUser;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `sc-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `sc-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`sc-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`sc-org-b-${suffix}`).rid, [b.id]);
	folder(projectA, a.id);
	folder(projectB, b.id);
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("create table as select refuses a folder the caller cannot write to", async () => {
	const name = `sc-a-${suffix}/planted_${suffix}`;
	await expect(userContext.run(bob, () => executeSqlQuery(`CREATE TABLE \`${name}\` AS SELECT 1 AS id`))).rejects.toThrow("no folder at");
	expect(resources.some((r) => r.name === `planted_${suffix}`)).toBe(false);
});

test("create table as select still works in the caller's own folder", async () => {
	const result = await userContext.run(alice, () => executeSqlQuery(`CREATE TABLE \`sc-a-${suffix}/own_${suffix}\` AS SELECT 1 AS id`));
	const rid = (result as { datasetRid?: string }).datasetRid as string;
	expect(resources.find((r) => r.rid === rid)?.parent).toBe(projectA);
});
