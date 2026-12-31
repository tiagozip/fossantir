import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;
const project = `ri.compass.main.folder.a17-${suffix}`;
const datasetRid = `ri.foundry.main.dataset.a17-${suffix}`;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};
const read = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await call(user, method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = as(await createUser({ username: `a17-owner-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `a17-viewer-${suffix}`, isAdmin: false }));
	outsider = as(await createUser({ username: `a17-outsider-${suffix}`, isAdmin: false }));
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `a17-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	resources.push({ rid: datasetRid, name: `a17-${suffix}`, type: "dataset", parent: project, createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const base = "/foundry-inference/api/inference-action";
const scope = { scopingEntityRid: project, configScopeType: "PROJECT_SCOPED" };
const request = (name: string) => ({ type: "applyMarkingsAction", applyMarkingsAction: { inferenceActionName: name, markingIds: [] } });

test("inference actions follow access to the project they are scoped to", async () => {
	const { inferenceActionRid } = await read(owner, "POST", `${base}/putInferenceActionForScope`, { scope, inferenceActionRequest: request("Mine") });
	const visible = async (user: CurrentUser) => (await read(user, "POST", `${base}/getInferenceActions`, { inferenceActionRids: [inferenceActionRid] })).inferenceActions.length;
	const listed = async (user: CurrentUser) => JSON.stringify(await read(user, "GET", `${base}/getAllInferenceActions`)).includes(inferenceActionRid);
	expect(await visible(viewer)).toBe(1);
	expect(await visible(outsider)).toBe(0);
	expect(await listed(viewer)).toBe(true);
	expect(await listed(outsider)).toBe(false);
	for (const user of [viewer, outsider]) {
		const refused = await read(user, "POST", `${base}/deleteInferenceActionsByRids`, { inferenceActionRids: [inferenceActionRid] });
		expect(refused.deletedInferenceActions).toEqual([]);
		expect(refused.undeletableInferenceActions[inferenceActionRid]?.type).toBe("permissionDenied");
		expect((await call(user, "POST", `${base}/updateInferenceAction`, { inferenceActionRid, updatedInferenceAction: request("Taken") })).status).toBe(403);
		expect((await call(user, "POST", `${base}/putInferenceActionForScope`, { scope, inferenceActionRequest: request("Injected") })).status).toBe(403);
	}
	expect(await visible(fallbackUser)).toBe(1);
	expect((await read(owner, "POST", `${base}/deleteInferenceActionsByRids`, { inferenceActionRids: [inferenceActionRid] })).deletedInferenceActions).toEqual([inferenceActionRid]);
	expect(await visible(owner)).toBe(0);
});
