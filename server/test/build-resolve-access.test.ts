import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { setDependencies } from "../lib/dependency-graph";
import { branches, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { startRun } from "../services/build2";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const paths = ["resolveBuild", "resolveBuild2", "resolve-build2-on-behalf"];

const member = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	setOrganizationMembers(createOrganization(`${name}-org-${suffix}`).rid, [id]);
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const dataset = (owner: CurrentUser, name: string) => {
	const rid = `ri.foundry.main.dataset.resolve-${name}-${suffix}`;
	const at = new Date().toISOString();
	resources.push({ rid, name: `resolve-${name}-${suffix}`, type: "dataset", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: at, updatedAt: at });
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.resolve-${name}-${suffix}`, datasetRid: rid, parentBranchId: null, createdAt: at });
	return rid;
};

const resolve = (user: CurrentUser, path: string, payload: unknown) => {
	const url = new URL(`http://localhost/build2/api/manager/${path}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
	return userContext.run(user, async () => {
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${path}`);
		return response;
	});
};

let alice: CurrentUser;
let bob: CurrentUser;
let hidden: string;
let shared: string;
let output: string;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	alice = await member("resolve-alice");
	bob = await member("resolve-bob");
	hidden = dataset(bob, "hidden");
	shared = dataset(alice, "shared");
	output = dataset(alice, "output");
	await setDependencies(output, [{ rid: hidden }, { rid: shared }]);
	await userContext.run(bob, () => startRun(hidden, "master"));
});

afterAll(async () => {
	await setDependencies(output, []);
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("build resolution refuses targets the caller cannot read", async () => {
	for (const path of paths) {
		expect((await resolve(bob, path, { datasetRid: hidden })).status).toBe(200);
		expect([403, 404]).toContain((await resolve(alice, path, { datasetRid: hidden })).status);
		expect([403, 404]).toContain((await resolve(alice, path, { datasetRids: [output, hidden] })).status);
	}
});

test("build resolution leaves unreadable upstream datasets out of the graph", async () => {
	for (const path of paths) {
		const response = await resolve(alice, path, { datasetRid: output, includeUpstream: true });
		expect(response.status).toBe(200);
		const text = await response.text();
		expect(text).not.toContain(hidden);
		const graph = JSON.parse(text);
		expect(graph.datasetRids).toEqual([shared, output]);
		expect(graph.dependencies).toEqual({ [output]: [shared], [shared]: [] });
	}
});
