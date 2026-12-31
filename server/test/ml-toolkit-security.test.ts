import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { settleMlRuns } from "../services/ml-toolkit";
import { modelVersionsOf } from "../services/models";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const previousCustom = process.env.FOSSANTIR_ML_CUSTOM_PYTHON;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	process.env.FOSSANTIR_ML_CUSTOM_PYTHON = "1";
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	if (previousCustom === undefined) delete process.env.FOSSANTIR_ML_CUSTOM_PYTHON;
	else process.env.FOSSANTIR_ML_CUSTOM_PYTHON = previousCustom;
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
	const response = await userContext.run(user, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const data = {
	columns: ["a", "value"],
	rows: Array.from({ length: 20 }, (_, i) => [i, i * 2]),
};
const spec = {
	framework: "sklearn",
	task: "tabular-regression",
	target: "value",
	features: ["a"],
};

test("a viewer cannot train a new version into a model they can't edit", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const ownerUser = await createUser({ username: `mlt-own-${suffix}` });
	const viewerUser = await createUser({ username: `mlt-view-${suffix}` });
	const owner = as(ownerUser);
	const viewer = as(viewerUser);
	const org = createOrganization(`mlt-org-${suffix}`);
	setOrganizationMembers(org.rid, [ownerUser.id, viewerUser.id]);
	const projectRid = `ri.compass.main.folder.mlt-${suffix}`;
	const modelRid = `ri.models.main.model.mlt-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid: projectRid,
		name: `mlt-proj-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: ownerUser.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	resources.push({
		rid: modelRid,
		name: `mlt-model-${suffix}`,
		type: "model",
		parent: projectRid,
		createdBy: ownerUser.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	state.roleGrants[projectRid] = [
		{ role: "compass:manage", principal: { type: "USER", id: ownerUser.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewerUser.id } },
	];

	const attempt = await call(viewer, "POST", "/models/api/ml/train?wait=true", {
		modelRid,
		spec,
		data,
	});
	expect(attempt.status).toBe(403);
	expect(modelVersionsOf(modelRid)).toHaveLength(0);

	const mine = await call(owner, "POST", "/models/api/ml/train?wait=true", {
		modelRid,
		spec,
		data,
	});
	expect(mine.status).toBe(200);
	expect(modelVersionsOf(modelRid)).toHaveLength(1);
	await settleMlRuns();

	const upload = await call(viewer, "POST", "/models/api/ml/adapters", {
		modelRid,
		spec: { task: "tabular-regression" },
		files: { "adapter.py": "x = 1\n" },
	});
	expect(upload.status).toBe(403);
	expect(modelVersionsOf(modelRid)).toHaveLength(1);

	delete state.roleGrants[projectRid];
}, 120_000);

test("another user's training run is not visible through the run list or by rid", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const ownerUser = await createUser({ username: `mlt-own2-${suffix}` });
	const outsiderUser = await createUser({ username: `mlt-out-${suffix}` });
	const owner = as(ownerUser);
	const outsider = as(outsiderUser);
	setOrganizationMembers(createOrganization(`mlt-org2-${suffix}`).rid, [
		ownerUser.id,
	]);
	setOrganizationMembers(createOrganization(`mlt-org3-${suffix}`).rid, [
		outsiderUser.id,
	]);

	const mine = await call(owner, "POST", "/models/api/ml/train?wait=true", {
		spec,
		data,
		name: `private-${suffix}`,
	});
	expect(mine.status).toBe(200);
	const run = (await mine.json()) as { rid: string };
	await settleMlRuns();

	const listed = await call(outsider, "GET", "/models/api/ml/runs");
	const listedBody = (await listed.json()) as { runs: { rid: string }[] };
	expect(listedBody.runs.some((item) => item.rid === run.rid)).toBe(false);
	expect((await call(owner, "GET", `/models/api/ml/runs/${run.rid}`)).status).toBe(200);
}, 120_000);
