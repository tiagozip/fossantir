process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.sec20-gql-${suffix}`;
const dataset = `ri.foundry.main.dataset.sec20-gql-${suffix}`;
let owner: CurrentUser;
let viewer: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const bulk = (user: CurrentUser, query: string, variables: unknown) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			requests: [{ hash: "h1", name: "Op", variables }],
			operations: { h1: query },
		}),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("", { status: 599 }));
};

beforeAll(async () => {
	owner = as(await createUser({ username: `sec20-gql-owner-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `sec20-gql-viewer-${suffix}`, isAdmin: false }));
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `sec20-gql-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: `sec20-data-${suffix}`, type: "dataset", parent: project, createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	await loadServices();
});

afterAll(() => {
	delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
});

const nameOf = () => resources.find((item) => item.rid === dataset)?.name;

test("a viewer cannot rename a resource through a graphql mutation", async () => {
	const before = nameOf();
	const response = await bulk(
		viewer,
		'mutation Op($rid: RID!) { renameResource(rid: $rid, newName: "pwned") { resource { rid name } error } }',
		{ rid: dataset },
	);
	expect(response.status).toBe(403);
	expect(nameOf()).toBe(before);
});

test("a viewer cannot trash a resource through a graphql mutation", async () => {
	const response = await bulk(viewer, "mutation Op($rids: [RID!]!) { trashResources(rids: $rids) { rid trashedStatus } }", { rids: [dataset] });
	expect(response.status).toBe(403);
});

test("the owner still renames through the same mutation and a viewer still reads", async () => {
	const renamed = await bulk(
		owner,
		`mutation Op($rid: RID!) { renameResource(rid: $rid, newName: "sec20-renamed-${suffix}") { resource { rid name } error } }`,
		{ rid: dataset },
	);
	expect(renamed.status).toBe(200);
	expect(nameOf()).toBe(`sec20-renamed-${suffix}`);
	const read = await bulk(viewer, "query Op($rid: RID!) { resourceMetadata(rid: $rid) { rid name _id } }", { rid: dataset });
	expect(read.status).toBe(200);
	expect(await read.text()).toContain(`sec20-renamed-${suffix}`);
});
