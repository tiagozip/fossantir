import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { registerSourceFunction } from "../services/function-registry";

const suffix = crypto.randomUUID().slice(0, 8);
const typeName = `fnid_${suffix}`;
const project = `ri.compass.main.folder.fnid-${suffix}`;
const dataset = `ri.foundry.main.dataset.fnid-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = (user: CurrentUser, path: string, data: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) as Response);
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `fnid-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `fnid-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`fnid-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`fnid-b-${suffix}`).rid, [b.id]);
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `fnid-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: typeName, type: "dataset", parent: project, createdBy: a.id, createdAt: now, updatedAt: now });
	const txn = `ri.foundry-catalog.main.transaction.fnid-${suffix}`;
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,secret\n1,alice-only\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: true }, { name: "secret", type: "STRING", nullable: true }] });
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const reader = () => {
	const result = registerSourceFunction({
		displayName: "reader",
		source: `export default async (ctx: any) => JSON.stringify((await ctx.objects.page({ type: "base", base: { objectTypeId: "${typeName}" } }, { pageSize: 10 })).objects)`,
		inputs: [],
		output: { type: "string", string: {} },
	});
	if ("error" in result) throw new Error(result.error);
	return result;
};

test("a function reads objects as the caller, not as the admin", async () => {
	const { functionRid, functionVersion } = reader();
	const path = `/function-executor/api/functions/${functionRid}/versions/${functionVersion}/execute`;
	const own = await (await call(alice, path, { parameters: {} })).json();
	expect(own.executionResult.type).toBe("success");
	expect(own.executionResult.success.returnValue).toContain("alice-only");
	const foreign = await (await call(bob, path, { parameters: {} })).json();
	expect(JSON.stringify(foreign)).not.toContain("alice-only");
	expect(foreign.executionResult.type).toBe("failed");
});
