import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { runNotebook } from "../lib/notebook-runtime";
import { branches, files, resources, schemas, transactions } from "../lib/store";

const suffix = crypto.randomUUID().slice(0, 8);
const alicesProject = `ri.compass.main.folder.nbp-a-${suffix}`;
const bobsProject = `ri.compass.main.folder.nbp-b-${suffix}`;
const victim = `ri.foundry.main.dataset.nbp-${suffix}`;
const victimName = `nbp-victim-${suffix}`;
const previous = { authz: process.env.FOSSANTIR_ENFORCE_AUTHZ, exec: process.env.FOSSANTIR_CODE_EXECUTION };
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const resource = (rid: string, type: "compass-project" | "dataset", parent: string, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid === victim ? victimName : rid, type, parent, createdBy, createdAt: now, updatedAt: now });
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	process.env.FOSSANTIR_CODE_EXECUTION = "all";
	alice = as(await createUser({ username: `nbp-alice-${suffix}`, isAdmin: false }));
	bob = as(await createUser({ username: `nbp-bob-${suffix}`, isAdmin: false }));
	resource(alicesProject, "compass-project", "ri.compass.main.folder.0", alice.id);
	resource(bobsProject, "compass-project", "ri.compass.main.folder.0", bob.id);
	resource(victim, "dataset", alicesProject, alice.id);
	state.roleGrants[alicesProject] = [{ role: "compass:manage", principal: { type: "USER", id: alice.id } }];
	state.roleGrants[bobsProject] = [{ role: "compass:manage", principal: { type: "USER", id: bob.id } }];
	const now = new Date().toISOString();
	const txn = `ri.foundry-catalog.main.transaction.nbp-${suffix}`;
	branches.push({ id: "master", rid: `ri.foundry.main.branch.nbp-${suffix}`, datasetRid: victim, parentBranchId: null, createdAt: now });
	transactions.push({ rid: txn, datasetRid: victim, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	files.push({ path: "data.csv", datasetRid: victim, transactionRid: txn, sizeBytes: 9, content: "id\n1\n" });
	schemas.push({ datasetRid: victim, branchId: "master", fields: [{ name: "id", type: "LONG", nullable: true }] });
});

afterAll(() => {
	for (const [key, value] of [
		["FOSSANTIR_ENFORCE_AUTHZ", previous.authz],
		["FOSSANTIR_CODE_EXECUTION", previous.exec],
	] as const) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
});

test("a notebook cannot overwrite a dataset its user cannot write", async () => {
	const result = await userContext.run(bob, () =>
		runNotebook({
			cells: [`publish_dataset("${victimName}", [{"id": 666}])`],
			outputParent: bobsProject,
		}),
	);
	expect(result.published).toEqual([]);
	expect(result.ok).toBe(false);
	const committed = transactions.filter((t) => t.datasetRid === victim);
	expect(committed).toHaveLength(1);
	expect(files.filter((f) => f.datasetRid === victim).map((f) => f.content)).toEqual(["id\n1\n"]);
});

test("a notebook cannot create a dataset in a project its user cannot write", async () => {
	const result = await userContext.run(bob, () =>
		runNotebook({
			cells: [`publish_dataset("nbp-planted-${suffix}", [{"id": 1}])`],
			outputParent: alicesProject,
		}),
	);
	expect(result.ok).toBe(false);
	expect(resources.some((r) => r.name === `nbp-planted-${suffix}`)).toBe(false);
});

test("a notebook can still publish into the project its user writes", async () => {
	const result = await userContext.run(bob, () =>
		runNotebook({
			cells: [`publish_dataset("nbp-own-${suffix}", [{"id": 1}])`],
			outputParent: bobsProject,
		}),
	);
	expect(result.ok).toBe(true);
	expect(result.published).toHaveLength(1);
});
