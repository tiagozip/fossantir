import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { addMember, createGroup, createUser, removeMember } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { assertMarkingAccess, MarkingAccessError, markingsOf } from "../lib/markings-enforce";
import { branches, files, type Resource, resources, transactions } from "../lib/store";
import type { Service } from "../router";
import dataProxy from "../services/foundry-data-proxy";
import markings from "../services/markings";

const base = "/multipass/api/authz/markings";
const proxy = "/foundry-data-proxy/api/dataproxy/datasets";

const call = async (service: Service, method: string, path: string, payload: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	const text = response ? await response.text() : "";
	return { status: response?.status, text, body: text.startsWith("{") ? JSON.parse(text) : undefined };
};

const as =
	(user: CurrentUser) =>
	<T>(run: () => Promise<T>) =>
		userContext.run(user, run);

const asCurrent = (id: string, username: string): CurrentUser => ({
	id,
	username,
	displayName: username,
	email: `${username}@example.com`,
	isAdmin: false,
});

const stamp = new Date().toISOString();
const resource = (rid: string, type: Resource["type"], parent: string | null, markingIds?: string[]): Resource => ({
	rid,
	name: rid,
	type,
	parent,
	createdBy: "test",
	createdAt: stamp,
	updatedAt: stamp,
	markings: markingIds,
});

const projectRid = "ri.compass.main.folder.mk-project";
const folderRid = "ri.compass.main.folder.mk-folder";
const datasetRid = "ri.foundry.main.dataset.mk-dataset";
const innerRid = "ri.foundry.main.dataset.mk-inner";
const plainRid = "ri.foundry.main.dataset.mk-plain";

let markingId = "";
let projectMarkingId = "";
let groupId = "";
let alice: CurrentUser;
let bob: CurrentUser;

const read = (path: string) => call(dataProxy, "GET", `${proxy}/${path}`);

beforeAll(async () => {
	await pg`delete from kv where namespace = 'multipass-markings'`;
	const suffix = crypto.randomUUID().slice(0, 8);
	const [a, b] = await Promise.all([
		createUser({ username: `alice-${suffix}` }),
		createUser({ username: `bob-${suffix}` }),
	]);
	alice = asCurrent(a.id, a.username);
	bob = asCurrent(b.id, b.username);
	groupId = (await createGroup(`readers-${suffix}`)).id;

	const category = (await call(markings, "POST", `${base}/categories/v2`, { displayName: `Sensitivity-${suffix}` })).body;
	const create = async (displayName: string, principalIdsToGrant: string[] = []) =>
		(
			await call(markings, "POST", `${base}/categories/${category.category.id}/markings/v2`, {
				displayName,
				principalIdsToGrant,
			})
		).body.marking.id as string;
	markingId = await create("Secret", [groupId]);
	projectMarkingId = await create("Project secret", [bob.id]);

	resources.push(
		resource(projectRid, "folder", null, [projectMarkingId]),
		resource(folderRid, "folder", projectRid, [markingId]),
		resource(datasetRid, "dataset", folderRid),
		resource(innerRid, "dataset", projectRid),
		resource(plainRid, "dataset", null),
	);
	for (const rid of [datasetRid, innerRid, plainRid]) {
		branches.push({ id: "master", rid: `${rid}.master`, datasetRid: rid, parentBranchId: null, createdAt: stamp });
		transactions.push({
			rid: `${rid}.txn`,
			datasetRid: rid,
			branchId: "master",
			status: "COMMITTED",
			type: "SNAPSHOT",
			startedAt: stamp,
			closedAt: stamp,
		});
		const content = "a,b\n1,2\n";
		files.push({ path: "data.csv", datasetRid: rid, transactionRid: `${rid}.txn`, sizeBytes: content.length, content });
	}
});

test("markings are inherited down the compass tree", () => {
	expect(markingsOf(datasetRid).sort()).toEqual([markingId, projectMarkingId].sort());
	expect(markingsOf(innerRid)).toEqual([projectMarkingId]);
	expect(markingsOf(plainRid)).toEqual([]);
});

test("a dataset without markings stays readable by anyone", async () => {
	const res = await as(alice)(() => read(`${plainRid}/branches/master/csv`));
	expect(res.status).toBe(200);
	expect(res.text).toContain("1,2");
});

test("a user outside every marking is denied with the missing ids", async () => {
	const res = await as(alice)(() => read(`${datasetRid}/branches/master/csv`));
	expect(res.status).toBe(403);
	expect(res.body.errorName).toBe("Default:PermissionDenied");
	expect(res.body.errorCode).toBe("PERMISSION_DENIED");
	expect(res.body.parameters.missingMarkingIds.sort()).toEqual([markingId, projectMarkingId].sort());
	await expect(assertMarkingAccess(alice, datasetRid)).rejects.toBeInstanceOf(MarkingAccessError);
});

test("every read path is gated", async () => {
	for (const tail of [
		"branches/master/csv",
		"branches/master/csvs",
		"branches/master/preview",
		"branches/master/files",
		"branches/master/data.csv",
		"transactions/x/data.csv",
	]) {
		const res = await as(alice)(() => read(`${datasetRid}/${tail}`));
		expect(res.status).toBe(403);
	}
});

test("granting through a group opens that marking and the project marking still applies", async () => {
	await addMember(groupId, alice.id);
	const partial = await as(alice)(() => read(`${datasetRid}/branches/master/preview`));
	expect(partial.status).toBe(403);
	expect(partial.body.parameters.missingMarkingIds).toEqual([projectMarkingId]);
	await call(markings, "POST", `${base}/access/update`, [
		{ markingId: projectMarkingId, principalIdsToGrant: [alice.id], principalIdsToRevoke: [] },
	]);
	const preview = await as(alice)(() => read(`${datasetRid}/branches/master/preview`));
	expect(preview.status).toBe(200);
	const download = await as(alice)(() => read(`${datasetRid}/branches/master/csvs`));
	expect(download.status).toBe(200);
});

test("removing the user from the group revokes access", async () => {
	await removeMember(groupId, alice.id);
	const res = await as(alice)(() => read(`${datasetRid}/branches/master/csv`));
	expect(res.status).toBe(403);
	expect(res.body.parameters.missingMarkingIds).toEqual([markingId]);
});

test("a marking on the project is inherited by datasets inside it", async () => {
	const holding = await as(alice)(() => read(`${innerRid}/branches/master/csv`));
	expect(holding.status).toBe(200);
	await call(markings, "POST", `${base}/access/update`, [
		{ markingId: projectMarkingId, principalIdsToGrant: [], principalIdsToRevoke: [alice.id] },
	]);
	const revoked = await as(alice)(() => read(`${innerRid}/branches/master/csv`));
	expect(revoked.status).toBe(403);
	expect(revoked.body.parameters.missingMarkingIds).toEqual([projectMarkingId]);
	const granted = await as(bob)(() => read(`${innerRid}/branches/master/csv`));
	expect(granted.status).toBe(200);
});

test("access/principals returns real principal lists", async () => {
	const res = await call(markings, "POST", `${base}/access/principals`, { principalIds: [groupId, bob.id, alice.id] });
	expect(res.status).toBe(200);
	const found = res.body.categoryAndMarkingIds;
	expect(found[groupId].markingIds).toEqual([markingId]);
	expect(found[bob.id].markingIds).toEqual([projectMarkingId]);
	expect(found[alice.id].markingIds).toEqual([]);
	expect(found[bob.id].categoryIds.length).toBe(1);
	await addMember(groupId, alice.id);
	const viaGroup = await call(markings, "POST", `${base}/access/principals`, { principalIds: [alice.id] });
	expect(viaGroup.body.categoryAndMarkingIds[alice.id].markingIds).toEqual([markingId]);
	await removeMember(groupId, alice.id);
});

test("the env switch turns enforcement off", async () => {
	process.env.FOSSANTIR_ENFORCE_MARKINGS = "false";
	try {
		const res = await as(alice)(() => read(`${datasetRid}/branches/master/csv`));
		expect(res.status).toBe(200);
	} finally {
		delete process.env.FOSSANTIR_ENFORCE_MARKINGS;
	}
});
