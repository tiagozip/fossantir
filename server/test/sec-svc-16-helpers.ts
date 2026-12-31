import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

export const call = async (
	user: CurrentUser,
	method: string,
	path: string,
	data?: unknown,
	contentType = "application/json",
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": contentType },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(
		user,
		async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 200 }),
	);
};

export const prepareFixture = async (label: string) => {
	const suffix = `${label}-${crypto.randomUUID().slice(0, 8)}`;
	const projectA = `ri.compass.main.folder.sf-a-${suffix}`;
	const datasetA = `ri.foundry.main.dataset.sf-a-${suffix}`;
	const txnA = `ri.foundry-catalog.main.transaction.sf-a-${suffix}`;
	const a = await createUser({ username: `sf-alice-${suffix}` });
	const b = await createUser({ username: `sf-bob-${suffix}` });
	const v = await createUser({ username: `sf-viewer-${suffix}` });
	setOrganizationMembers(createOrganization(`sf-org-a-${suffix}`).rid, [a.id, v.id]);
	setOrganizationMembers(createOrganization(`sf-org-b-${suffix}`).rid, [b.id]);
	const now = new Date().toISOString();
	resources.push({ rid: projectA, name: `secretname${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: now, updatedAt: now });
	resources.push({ rid: datasetA, name: `secretname${suffix}`, type: "dataset", parent: projectA, createdBy: a.id, createdAt: now, updatedAt: now });
	branches.push({ id: "master", rid: `ri.foundry.main.branch.sf-${suffix}`, datasetRid: datasetA, parentBranchId: null, createdAt: now });
	transactions.push({ rid: txnA, datasetRid: datasetA, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	files.push({ path: "part-0.csv", datasetRid: datasetA, transactionRid: txnA, sizeBytes: 20, content: "id,secret\n1,hunter2\n" });
	schemas.push({
		datasetRid: datasetA,
		branchId: "master",
		fields: [
			{ name: "id", type: "STRING", nullable: true },
			{ name: "secret", type: "STRING", nullable: true },
		],
	});
	state.roleGrants[projectA] = [
		{ role: "compass:manage", principal: { type: "USER", id: a.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
	await loadServices();
	return { suffix, projectA, datasetA, txnA, alice: as(a), bob: as(b), viewer: as(v) };
};
