import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, deleteOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8).replaceAll("-", "");
const project = `ri.compass.main.folder.ffp-${suffix}`;
const dataset = `ri.foundry.main.dataset.ffp-${suffix}`;
const txn = `ri.foundry-catalog.main.transaction.ffp-${suffix}`;
const typeId = `ffp_${suffix}`;
const formId = `ri.fforms.main.form.${typeId}`;
const objectId = `ri.phonograph2-objects.main.object.${typeId}.1`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let viewer: CurrentUser;
let organizationRid: string;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });

const call = (user: CurrentUser, path: string, input: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost/fforms-server/api${path}`);
		const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), url, url.pathname);
		if (!response) throw new Error(`unhandled ${path}`);
		return response;
	});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const owner = await createUser({ username: `ffp-owner-${suffix}`, isAdmin: false });
	const v = await createUser({ username: `ffp-viewer-${suffix}`, isAdmin: false });
	viewer = as(v);
	organizationRid = createOrganization(`ffp-org-${suffix}`).rid;
	setOrganizationMembers(organizationRid, [owner.id, v.id]);
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `ffp-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: typeId, type: "dataset", parent: project, createdBy: owner.id, createdAt: now, updatedAt: now });
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.ffp-${suffix}`, datasetRid: dataset, parentBranchId: null, createdAt: now });
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,region,secret\n1,eu,topsecret\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: true }, { name: "region", type: "STRING", nullable: true }, { name: "secret", type: "STRING", nullable: true }] });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
	await loadServices();
	attachPolicy(dataset, "gps:view", { condition: { type: "true" }, columnPolicies: { secret: { type: "false" } } });
});

const drop = <T>(list: T[], match: (item: T) => boolean) => {
	for (let index = list.length - 1; index >= 0; index -= 1) if (match(list[index])) list.splice(index, 1);
};

afterAll(() => {
	clearPolicies(dataset);
	drop(resources, (item) => item.rid.includes(suffix) || item.name.includes(suffix));
	drop(schemas, (item) => item.datasetRid === dataset);
	drop(files, (item) => item.datasetRid === dataset);
	drop(transactions, (item) => item.datasetRid === dataset);
	drop(branches, (item) => item.datasetRid === dataset);
	delete state.roleGrants[project];
	deleteOrganization(organizationRid);
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("form entry reads apply the dataset's column policy", async () => {
	const response = await call(viewer, `/entries/v1/${formId}/get`, [{ type: "phonograph", phonograph: { objectId } }]);
	expect(response.status).toBe(200);
	const entries = await response.json();
	const text = JSON.stringify(entries);
	expect(text).not.toContain("topsecret");
});
