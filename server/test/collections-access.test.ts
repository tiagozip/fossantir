import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { kvGet } from "../db";
import type { Collection } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let alice: CurrentUser;
let bob: CurrentUser;

const userNamed = async (name: string): Promise<CurrentUser> => {
	const created = await createUser({ username: `${name}-${suffix}` });
	return { id: created.id, username: created.username, displayName: name, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const addProject = (owner: string, name: string) => {
	const at = new Date().toISOString();
	const rid = `ri.compass.main.folder.${name}-${suffix}`;
	resources.push({ rid, name: `${name}-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner, createdAt: at, updatedAt: at });
	return rid;
};

const childrenOf = async (rid: string) =>
	(await call(alice, "GET", `/collections/${rid}/children`)).body.values.map((item: { childRid: string }) => item.childRid);

beforeAll(async () => {
	await loadServices();
	alice = await userNamed("coll-alice");
	bob = await userNamed("coll-bob");
});

test("only people who may curate a collection can add or remove its resources", async () => {
	const own = addProject(alice.id, "coll-own");
	const foreign = addProject(bob.id, "coll-foreign");
	const { body: rid } = await call(alice, "POST", "/collections", { name: `curated-${suffix}` });
	expect((await call(alice, "POST", "/batch/collections/resources/update", { diffType: "ADD", collectionsToUpdatingResources: { [rid]: [own] } })).status).toBe(204);
	expect(await childrenOf(rid)).toEqual([own]);

	const added = await call(bob, "PUT", `/collections/resources/${foreign}`, { collectionDiff: { [rid]: "ADD" } });
	expect(added.status).toBe(403);
	const batch = await call(bob, "POST", "/batch/collections/resources/update", { diffType: "ADD", collectionsToUpdatingResources: { [rid]: [foreign] } });
	expect(batch.status).toBe(403);
	expect(await childrenOf(rid)).toEqual([own]);

	const listed = async (user: CurrentUser) =>
		(await call(user, "GET", "/collections")).body.values.find((item: { rid: string }) => item.rid === rid);
	expect((await listed(alice)).operations).toContain("compass:collections:add-resources");
	expect((await listed(bob)).operations).not.toContain("compass:collections:add-resources");
	expect((await listed(bob)).operations).not.toContain("compass:collections:delete");
});

test("a refused update leaves every collection in the batch untouched", async () => {
	const foreign = addProject(bob.id, "coll-batch");
	const { body: theirs } = await call(alice, "POST", "/collections", { name: `batch-alice-${suffix}` });
	const { body: mine } = await call(bob, "POST", "/collections", { name: `batch-bob-${suffix}` });
	const response = await call(bob, "PUT", `/collections/resources/${foreign}`, { collectionDiff: { [mine]: "ADD", [theirs]: "ADD" } });
	expect(response.status).toBe(403);
	expect(await childrenOf(mine)).toEqual([]);
	expect((await call(bob, "PUT", `/collections/resources/${foreign}`, { collectionDiff: { [mine]: "ADD" } })).body).toEqual([mine]);
});

test("organization markings on a collection are saved on create and patched on update", async () => {
	const [first, second] = [`mark-a-${suffix}`, `mark-b-${suffix}`];
	const { body: rid } = await call(alice, "POST", "/collections", { name: `marked-${suffix}`, organizationMarkingIds: [first] });
	const read = async () => (await call(alice, "POST", "/batch/collections", [rid])).body[rid].securedProperties.organizationMarkings;
	expect(await read()).toEqual([first]);
	const updated = await call(alice, "PUT", `/collections/${rid}`, {
		name: `marked-${suffix}`,
		organizationMarkingPatches: [{ patchOperation: "ADD", markingId: second }, { patchOperation: "REMOVE", markingId: first }],
	});
	expect(updated.body.securedProperties.organizationMarkings).toEqual([second]);
	expect(await read()).toEqual([second]);
	const stored = await kvGet<{ collections: Collection[] }>("compass", "state");
	expect(stored?.collections.find((item) => item.rid === rid)?.organizationMarkings).toEqual([second]);
});
