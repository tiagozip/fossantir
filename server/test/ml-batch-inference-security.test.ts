import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { settleBatchInference } from "../services/ml-batch-inference";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

const call = async (
	user: CurrentUser,
	method: string,
	path: string,
	data?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, () => dispatch(req, url, url.pathname));
};

const dataset = (suffix: string, createdBy: string, parent: string) => {
	const rid = `ri.foundry.main.dataset.bi-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid,
		name: `bi-${suffix}`,
		type: "dataset",
		parent,
		createdBy,
		createdAt: stamp,
		updatedAt: stamp,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.bi-${suffix}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: stamp,
	});
	const transactionRid = `ri.foundry-catalog.main.transaction.bi-${suffix}`;
	transactions.push({
		rid: transactionRid,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	const content = "id,x\n1,2\n";
	files.push({
		path: "data.csv",
		datasetRid: rid,
		transactionRid,
		sizeBytes: content.length,
		content,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [
			{ name: "id", type: "INTEGER", nullable: true },
			{ name: "x", type: "INTEGER", nullable: true },
		],
	});
	return rid;
};

test("a viewer cannot launch a batch inference job that writes into a dataset they can't edit", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const ownerUser = await createUser({ username: `bi-own-${suffix}` });
	const viewerUser = await createUser({ username: `bi-view-${suffix}` });
	const owner = as(ownerUser);
	const viewer = as(viewerUser);
	const org = createOrganization(`bi-org-${suffix}`);
	setOrganizationMembers(org.rid, [ownerUser.id, viewerUser.id]);
	const projectRid = `ri.compass.main.folder.bi-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid: projectRid,
		name: `bi-proj-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: ownerUser.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	const input = dataset(`in-${suffix}`, ownerUser.id, projectRid);
	const output = dataset(`out-${suffix}`, ownerUser.id, projectRid);
	state.roleGrants[projectRid] = [
		{ role: "compass:manage", principal: { type: "USER", id: ownerUser.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewerUser.id } },
	];

	const asViewer = await call(viewer, "POST", "/foundry-ml-live/api/batchInference", {
		modelRid: "ri.models.main.model.whatever",
		inputDatasetRid: input,
		outputDatasetRid: output,
		outputColumn: "pred",
	});
	expect(asViewer?.status).toBe(403);
	await settleBatchInference();

	delete state.roleGrants[projectRid];
});

test("other users cannot list, read or cancel a batch inference job that is not theirs", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const ownerUser = await createUser({ username: `bi-own2-${suffix}` });
	const outsiderUser = await createUser({ username: `bi-out-${suffix}` });
	const owner = as(ownerUser);
	const outsider = as(outsiderUser);
	const org = createOrganization(`bi-org2-${suffix}`);
	setOrganizationMembers(org.rid, [ownerUser.id]);
	const org2 = createOrganization(`bi-org3-${suffix}`);
	setOrganizationMembers(org2.rid, [outsiderUser.id]);
	const projectRid = `ri.compass.main.folder.bi2-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid: projectRid,
		name: `bi-proj2-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: ownerUser.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	const input = dataset(`in2-${suffix}`, ownerUser.id, projectRid);
	const output = dataset(`out2-${suffix}`, ownerUser.id, projectRid);
	state.roleGrants[projectRid] = [
		{ role: "compass:manage", principal: { type: "USER", id: ownerUser.id } },
	];

	const created = await call(owner, "POST", "/foundry-ml-live/api/batchInference", {
		modelRid: "ri.models.main.model.secret-model",
		inputDatasetRid: input,
		outputDatasetRid: output,
		outputColumn: "pred",
	});
	expect(created?.status).toBe(200);
	const job = (await created?.json()) as { rid: string };
	await settleBatchInference();

	const listed = await call(outsider, "GET", "/foundry-ml-live/api/batchInference");
	const listedBody = (await listed?.json()) as { values: { rid: string }[] };
	expect(listedBody.values.some((item) => item.rid === job.rid)).toBe(false);

	const read = await call(
		outsider,
		"GET",
		`/foundry-ml-live/api/batchInference/${job.rid}`,
	);
	expect(read?.status).toBe(404);

	const canceled = await call(
		outsider,
		"POST",
		`/foundry-ml-live/api/batchInference/${job.rid}/cancel`,
	);
	expect(canceled?.status).toBe(404);

	delete state.roleGrants[projectRid];
});
