import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const base = "/ai-fde/api/ontologize";
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const res = await userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
	return { status: res.status, text: await res.text() };
};

beforeAll(async () => {
	const a = await createUser({ username: `ont-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `ont-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`ont-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`ont-org-b-${suffix}`).rid, [b.id]);
	await loadServices();
});

test("another organization cannot list, read, change or delete an ontologize job", async () => {
	const importRid = `ri.gotham.main.import.${suffix}`;
	const created = await call(alice, "POST", `${base}/create-ontologize-job`, { importRid, gothamObjectTypeUri: "alice-job-secret" });
	expect(created.status).toBe(200);
	const rid = JSON.parse(created.text).rid as string;
	expect((await call(alice, "GET", `${base}/all-object-jobs`)).text).toContain(rid);
	expect((await call(bob, "GET", `${base}/all-object-jobs`)).text).not.toContain("alice-job-secret");
	expect((await call(bob, "GET", `${base}/all-object-jobs/${importRid}`)).text).not.toContain("alice-job-secret");
	expect([403, 404]).toContain((await call(bob, "GET", `${base}/object-job/${rid}`)).status);
	expect([403, 404]).toContain((await call(bob, "GET", `${base}/${rid}/build-info`)).status);
	expect([403, 404]).toContain((await call(bob, "PUT", `${base}/${rid}/update-object-job`, { configuration: "bob-owned" })).status);
	expect([403, 404]).toContain((await call(bob, "POST", `${base}/${rid}/kickoff-build`, {})).status);
	expect([403, 404]).toContain((await call(bob, "POST", `${base}/kickoff-build-v2`, { ontologizeJobRid: rid })).status);
	expect([403, 404]).toContain((await call(bob, "DELETE", `${base}/${rid}/delete`)).status);
	const after = await call(alice, "GET", `${base}/object-job/${rid}`);
	expect(after.status).toBe(200);
	expect(JSON.parse(after.text).configuration).toBeUndefined();
	expect(JSON.parse(after.text).status).toBe("NOT_STARTED");
	expect((await call(alice, "PUT", `${base}/${rid}/update-object-job`, { configuration: "alice-own" })).status).toBe(200);
});
