import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import {
	branches,
	files,
	type Resource,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import { indexedSources, listSyncs, rowsOfLookup, suggestMatchingValues } from "../lib/fusion-sources";

const suffix = crypto.randomUUID().slice(0, 8);
const projectOwner = `ri.compass.main.folder.flu-owner-${suffix}`;
const datasetRid = `ri.foundry.main.dataset.flu-${suffix}`;
const datasetName = `secret-dataset-${suffix}`;
const txn = `ri.foundry-catalog.main.transaction.flu-${suffix}`;
const branch = `ri.foundry-catalog.main.branch.flu-${suffix}`;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

let owner: CurrentUser;
let intruder: CurrentUser;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const resource = (rid: string, name: string, type: Resource["type"], parent: string | null, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name, type, parent, createdBy, createdAt: now, updatedAt: now });
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const o = await createUser({ username: `flu-owner-${suffix}`, isAdmin: false });
	const i = await createUser({ username: `flu-intruder-${suffix}`, isAdmin: false });
	owner = as(o);
	intruder = as(i);
	const org = createOrganization(`flu-org-${suffix}`);
	setOrganizationMembers(org.rid, [o.id, i.id]);
	resource(projectOwner, `flu-project-${suffix}`, "compass-project", "ri.compass.main.folder.0", o.id);
	resource(datasetRid, datasetName, "dataset", projectOwner, o.id);
	const now = new Date().toISOString();
	branches.push({ id: "master", rid: branch, datasetRid, parentBranchId: null, createdAt: now });
	transactions.push({ rid: txn, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,name,ssn\n1,Alice,111-22-3333\n2,Bob,444-55-6666\n";
	files.push({ path: "part-0.csv", datasetRid, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({
		datasetRid,
		branchId: "master",
		fields: [
			{ name: "id", type: "INTEGER", nullable: true },
			{ name: "name", type: "STRING", nullable: true },
			{ name: "ssn", type: "STRING", nullable: true },
		],
	});
	state.roleGrants[projectOwner] = [
		{ role: "compass:manage", principal: { type: "USER", id: o.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("the owner can read the dataset through a fusion lookup", async () => {
	const rows = await userContext.run(owner, () => rowsOfLookup(datasetName));
	expect(rows?.length).toBe(2);
});

test("a user with no role on the dataset cannot read it through a fusion lookup", async () => {
	const rows = await userContext.run(intruder, () => rowsOfLookup(datasetName));
	expect(rows).toBeNull();
});

test("a user with no role on the dataset cannot exfiltrate values through fusion suggest", async () => {
	const result = await userContext.run(intruder, () =>
		suggestMatchingValues({ sourceIdentifier: datasetName, targetColumn: "ssn" }),
	);
	expect(result.results).toEqual([]);
});

test("a user with no role on the dataset does not see it in the source index or sync list", async () => {
	const seen = await userContext.run(owner, async () => ({
		sources: await indexedSources(),
		syncs: await listSyncs(),
	}));
	expect(seen.sources.some((s) => s.lookupName === datasetName)).toBe(true);
	expect(seen.syncs.some((s) => s.datasetRid === datasetRid)).toBe(true);
	const hidden = await userContext.run(intruder, async () => ({
		sources: await indexedSources(),
		syncs: await listSyncs(),
	}));
	expect(hidden.sources.some((s) => s.lookupName === datasetName)).toBe(false);
	expect(JSON.stringify(hidden.sources)).not.toContain("ssn");
	expect(hidden.syncs.some((s) => s.datasetRid === datasetRid)).toBe(false);
});
