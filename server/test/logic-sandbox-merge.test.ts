import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let owner: CurrentUser;
let outsider: CurrentUser;

beforeAll(async () => {
	const [a, b] = await Promise.all(["owner", "outsider"].map((name) => createUser({ username: `logic-${name}-${suffix}` })));
	setOrganizationMembers(createOrganization(`logic-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`logic-b-${suffix}`).rid, [b.id]);
	const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
	owner = as(a);
	outsider = as(b);
	await loadServices();
});

const call = async (path: string, data?: unknown, user = owner) => {
	const url = new URL(`http://localhost/eddie/api/logic${path}`);
	const method = data === undefined ? "GET" : "POST";
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, value: await response.json() };
};
const snapshot = (id: string) => ({ functions: [{ definition: { id } }] });

const setup = async () => {
	const { value } = await call("/create", { name: `Logic ${crypto.randomUUID()}` });
	const rid = value.logic.rid as string;
	const main = value.initialSandbox.id as string;
	const base = value.initialVersion.id as string;
	return { rid, main, base };
};

test("merging a sandbox returns the merged sandbox and a new head version", async () => {
	const { rid, main, base } = await setup();
	const branch = (await call(`/${rid}/sandboxes/create-v2`, { name: "feature", fromSandbox: main, fromVersion: base, branchingConfig: { type: "existingGlobalBranch", existingGlobalBranch: { globalBranchRid: `ri.branch.main.branch.${suffix}` } } })).value.sandbox;
	expect(branch).toMatchObject({ globalBranchRid: `ri.branch.main.branch.${suffix}`, fromSandbox: { id: main, version: base }, attribution: { user: owner.id } });
	const draft = (await call(`/${rid}/sandboxes/${branch.id}/push`, { currentVersionId: base, snapshot: snapshot("draft") })).value.newVersionId;
	const request = { sourceSandbox: branch.id, sourceVersionId: draft, targetSandbox: main, targetVersionId: base };
	expect((await call(`/${rid}/sandboxes/merge/checkConflicts`, request)).value.type).toBe("noConflicts");
	expect((await call(`/${rid}/sandboxes/merge`, request, outsider)).status).toBe(404);
	const merged = (await call(`/${rid}/sandboxes/merge`, request)).value;
	expect(merged.mergedSandbox).toBe(main);
	const latest = (await call(`/${rid}/sandboxes/${main}/latest`)).value;
	expect(latest.version.id).toBe(merged.newVersion.id);
	expect(latest.logic).toEqual(snapshot("draft"));
	const listed = (await call(`/${rid}/sandboxes/get/all`)).value.sandboxes;
	expect(listed.find((item: { id: string }) => item.id === main)).toMatchObject({ version: merged.newVersion.id, attribution: { user: owner.id, time: expect.any(String) } });
	expect((await call(`/${rid}/sandboxes/merge/checkConflicts`, request)).value.type).toBe("conflicts");
	expect((await call(`/${rid}/sandboxes/merge`, request)).status).toBe(409);
	expect((await call(`/${rid}/sandboxes/merge`, { ...request, sourceSandbox: "missing" })).status).toBe(404);
	expect((await call(`/${rid}/sandboxes/${main}/latest`)).value.version.id).toBe(merged.newVersion.id);
});

test("sandboxes branch from the requested version and saves reject stale or unknown targets", async () => {
	const { rid, main, base } = await setup();
	const newer = (await call(`/${rid}/sandboxes/${main}/push`, { currentVersionId: base, snapshot: snapshot("newer") })).value.newVersionId;
	const branch = (await call(`/${rid}/sandboxes/create-v2`, { name: "old", fromSandbox: main, fromVersion: base })).value;
	expect(branch.version.id).toBe(base);
	expect(branch.sandbox.version).toBe(base);
	expect(branch.logic.functions).toEqual([]);
	const stale = await call(`/${rid}/sandboxes/${main}/push`, { currentVersionId: base, snapshot: snapshot("stale") });
	expect(stale.status).toBe(409);
	expect(stale.value.errorName).toBe("LogicBuilder:LogicWorkStateVersionConflict");
	expect((await call(`/${rid}/sandboxes/missing/push`, { snapshot: snapshot("lost") })).status).toBe(404);
	expect((await call(`/${rid}/sandboxes/${main}/latest`)).value.version.id).toBe(newer);
	expect((await call(`/${rid}/versions/missing`)).status).toBe(404);
	expect((await call(`/publish/${rid}/${main}`, { currentVersionId: "missing" })).status).toBe(404);
});

test("rebasing stores the resolved result the client submits", async () => {
	const { rid, main, base } = await setup();
	const branch = (await call(`/${rid}/sandboxes/create-v2`, { name: "feature", fromSandbox: main, fromVersion: base })).value.sandbox;
	const draft = (await call(`/${rid}/sandboxes/${branch.id}/push`, { snapshot: snapshot("draft") })).value.newVersionId;
	const target = (await call(`/${rid}/sandboxes/${main}/push`, { snapshot: snapshot("main") })).value.newVersionId;
	const rebase = { currentVersionId: draft, versionIdToRebaseOn: target };
	expect((await call(`/${rid}/sandboxes/${branch.id}/rebase`, { ...rebase, currentVersionId: base })).status).toBe(409);
	const rebased = (await call(`/${rid}/sandboxes/${branch.id}/rebase`, { ...rebase, rebaseResult: { logic: snapshot("resolved"), config: { mode: "resolved" } } })).value.newVersion;
	const latest = (await call(`/${rid}/sandboxes/${branch.id}/latest`)).value;
	expect(latest.version.id).toBe(rebased.id);
	expect(latest.logic).toEqual(snapshot("resolved"));
	expect(latest.configuration).toEqual({ mode: "resolved" });
	expect((await call(`/${rid}/versions/lowest-common-ancestor`, { left: target, right: rebased.id })).value.commonAncestor).toBe(target);
	const merging = (await call(`/${rid}/sandboxes/create-v2`, { name: "merging", fromSandbox: main, fromVersion: base })).value.sandbox;
	const mine = (await call(`/${rid}/sandboxes/${merging.id}/push`, { snapshot: snapshot("mine") })).value.newVersionId;
	await call(`/${rid}/sandboxes/${merging.id}/rebase`, { currentVersionId: mine, versionIdToRebaseOn: target });
	const combined = (await call(`/${rid}/sandboxes/${merging.id}/latest`)).value.logic.functions;
	expect(combined.map((item: { definition: { id: string } }) => item.definition.id).sort()).toEqual(["main", "mine"]);
});
