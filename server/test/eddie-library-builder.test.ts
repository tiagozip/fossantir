import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const base = "/eddie/api/library-builder/v1";
let alice: CurrentUser;
let bob: CurrentUser;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const res = await userContext.run(user, async () => dispatch(req, url, url.pathname));
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	const text = await res.text();
	return { status: res.status, data: text ? JSON.parse(text) : undefined };
};

const create = async () => {
	const created = await call(alice, "POST", `${base}/create`, { name: `Library ${suffix}`, initialBackendTypes: ["Spark"] });
	expect(created.status).toBe(200);
	return { rid: created.data.libraryDetails.rid as string, main: created.data.initialSandbox as { id: string; version: string } };
};

const snapshot = (name: string) => ({ expressions: [name], transforms: [], arguments: {} });

beforeAll(async () => {
	const a = await createUser({ username: `lib-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `lib-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`lib-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`lib-org-b-${suffix}`).rid, [b.id]);
	await loadServices();
});

test("the library editor saves, conflicts, branches and resets through eddie", async () => {
	const { rid, main } = await create();
	const load = (sandboxId: string) => call(alice, "PUT", `${base}/sandboxes/get-with-snapshot`, { libraryRid: rid, sandboxId });
	expect((await load(main.id)).data.version.backends).toEqual(["Spark"]);
	const saved = await call(alice, "POST", `${base}/${rid}/sandboxes/${main.id}/push`, { currentVersionId: main.version, librarySnapshot: snapshot("one"), backends: ["Flink"], message: "one" });
	expect(saved.status).toBe(200);
	const reloaded = (await load(main.id)).data;
	expect(reloaded.snapshot.expressions).toEqual(["one"]);
	expect(reloaded.version.backends).toEqual(["Flink"]);
	const stale = await call(alice, "POST", `${base}/${rid}/sandboxes/${main.id}/push`, { currentVersionId: main.version, librarySnapshot: snapshot("two") });
	expect(stale.status).toBe(409);
	expect(stale.data.errorName).toBe("LibraryBuilder:LibraryBuilderEditConflict");
	const branch = (await call(alice, "POST", `${base}/${rid}/sandboxes/create`, { name: "feature", fromVersion: main.version, fromSandbox: main.id })).data.sandbox;
	expect(branch.version).toBe(main.version);
	const reset = await call(alice, "POST", `${base}/${rid}/sandboxes/${branch.id}/hard-reset`, { currentVersionId: branch.version, versionToResetTo: reloaded.sandbox.version });
	expect(reset.data.snapshot.expressions).toEqual(["one"]);
	const beat = await call(alice, "POST", `${base}/${rid}/sandboxes/${branch.id}/session/s1/session-heartbeat`, "EDITING");
	expect(beat.data).toMatchObject({ sessionId: "s1", heartbeatType: "EDITING" });
	await call(alice, "POST", `${base}/${rid}/sandboxes/archive`, { sandboxesToArchive: [branch.id] });
	const archived = await call(alice, "POST", `${base}/${rid}/sandboxes/${branch.id}/push`, { currentVersionId: reloaded.sandbox.version, librarySnapshot: snapshot("three") });
	expect(archived.data.errorName).toBe("PipelineBuilder:SandboxIsArchived");
	expect((await load(branch.id)).data.snapshot.expressions).toEqual(["one"]);
});

test("protected branches are saved in settings and refuse direct saves", async () => {
	const { rid, main } = await create();
	const settings = await call(alice, "GET", `${base}/${rid}/settings`);
	expect(settings.data).toEqual({ settings: { protectedSandboxes: [] }, latestVersion: 1 });
	const updated = await call(alice, "POST", `${base}/${rid}/settings`, { expectedCurrentVersion: 1, newSettings: { ...settings.data.settings, protectedSandboxes: [main.id] } });
	expect(updated.status).toBe(200);
	expect((await call(alice, "GET", `${base}/${rid}/settings`)).data).toEqual({ settings: { protectedSandboxes: [main.id] }, latestVersion: 2 });
	expect((await call(alice, "POST", `${base}/${rid}/settings`, { expectedCurrentVersion: 1, newSettings: { protectedSandboxes: [] } })).status).toBe(409);
	const push = await call(alice, "POST", `${base}/${rid}/sandboxes/${main.id}/push`, { currentVersionId: main.version, librarySnapshot: snapshot("one") });
	expect(push.data.errorName).toBe("PipelineBuilder:SandboxIsProtected");
});

test("work state, approval policy and proposals share the eddie library", async () => {
	const { rid, main } = await create();
	const workState = `/eddie/api/library-workstate/${rid}/${main.id}`;
	expect((await call(alice, "GET", workState)).data.errorName).toBe("LibraryBuilder:WorkStateNotFound");
	const saved = await call(alice, "POST", workState, { workState: { logic: snapshot("draft") } });
	expect((await call(alice, "GET", workState)).data).toEqual(saved.data);
	expect((await call(bob, "GET", workState)).status).toBe(404);
	const policy = `/eddie/api/${rid}/library-approval-policy/v1`;
	expect((await call(alice, "POST", policy, { policy: { type: "none", none: {} } })).status).toBe(200);
	expect((await call(alice, "GET", policy)).data.policy.type).toBe("none");
	const branch = (await call(alice, "POST", `${base}/${rid}/sandboxes/create`, { name: "feature", fromSandbox: main.id })).data.sandbox;
	const proposal = await call(alice, "POST", `/eddie/api/library-builder/${rid}/proposals/create`, { details: { name: "Merge", sourceSandbox: branch.id, targetSandbox: main.id } });
	expect((await call(alice, "GET", `/eddie/api/library-builder/${proposal.data.proposal.rid}`)).data.proposal.details.name).toBe("Merge");
	expect((await call(bob, "GET", `/eddie/api/library-builder/${proposal.data.proposal.rid}`)).status).toBe(404);
});

test("another organization cannot read or change a library through eddie", async () => {
	const { rid, main } = await create();
	const refused = [
		await call(bob, "GET", `${base}/${rid}`),
		await call(bob, "GET", `${base}/${rid}/settings`),
		await call(bob, "PUT", `${base}/sandboxes/get-with-snapshot`, { libraryRid: rid, sandboxId: main.id }),
		await call(bob, "PUT", `${base}/${rid}/sandboxes-with-sandboxes`, { sandboxIds: [main.id] }),
		await call(bob, "POST", `${base}/${rid}/settings`, { newSettings: { protectedSandboxes: [main.id] } }),
		await call(bob, "POST", `${base}/${rid}/sandboxes/create`, { name: "bob" }),
		await call(bob, "POST", `${base}/${rid}/sandboxes/archive`, { sandboxesToArchive: [main.id] }),
		await call(bob, "POST", `${base}/${rid}/sandboxes/${main.id}/push`, { currentVersionId: main.version, librarySnapshot: snapshot("bob") }),
	];
	for (const response of refused) expect([403, 404]).toContain(response.status);
	const after = (await call(alice, "PUT", `${base}/sandboxes/get-with-snapshot`, { libraryRid: rid, sandboxId: main.id })).data;
	expect(after.sandbox).toMatchObject({ version: main.version, isArchived: false });
});
