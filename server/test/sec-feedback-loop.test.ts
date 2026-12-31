import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.fl-a-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;
const target = { type: "logic", logic: { rid: `logic-${suffix}` } };

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });

const call = (user: CurrentUser, action: string, input: unknown) =>
	userContext.run(user, async () => {
		const path = `/foundry-evals/api/feedback-loop/${action}`;
		const url = new URL(`http://localhost${path}`);
		const response = await dispatch(new Request(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), url, path);
		if (!response) throw new Error(`unhandled ${action}`);
		return response;
	});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `fl-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `fl-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	const orgA = createOrganization(`fl-org-a-${suffix}`);
	const orgB = createOrganization(`fl-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	const now = new Date().toISOString();
	resources.push({ rid: projectA, name: `fl-a-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: now, updatedAt: now });
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("another organization cannot read, list or overwrite a feedback loop", async () => {
	const created = await (await call(alice, "create", { parentRid: projectA, name: "Review", feedbackLoop: { executionTargets: [{ locator: target }] } })).json();
	const rid = created.success.feedbackLoop.rid;
	expect((await call(bob, "get", { rid })).status).toBe(404);
	expect((await call(bob, "update", { rid, feedbackLoop: { executionTargets: [{ locator: { type: "logic", logic: { rid: "hijacked" } } }] } })).status).toBe(404);
	expect(await (await call(bob, "batch-get", { rids: [rid] })).json()).toEqual({ feedbackLoops: [] });
	expect(await (await call(bob, "get-for-target", { target })).json()).toEqual({ feedbackLoops: [] });
	const after = await (await call(alice, "get", { rid })).json();
	expect(after.feedbackLoop.executionTargets).toEqual([{ locator: target }]);
	expect((await call(bob, "create", { parentRid: projectA, name: "Theirs", feedbackLoop: { executionTargets: [{ locator: target }] } })).status).toBe(404);
});
