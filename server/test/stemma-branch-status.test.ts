import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { commitToBranch, createBranch } from "../lib/code-repo";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;

const member = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	setOrganizationMembers(createOrganization(`${name}-org-${suffix}`).rid, [id]);
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/stemma/api${path}`);
	const req = new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	alice = await member("bs-alice");
	bob = await member("bs-bob");
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("branch status follows pushes and stays hidden from other organizations", async () => {
	const created = await call(alice, "POST", "/repos", { name: `status-${suffix}` });
	expect(created.status).toBe(200);
	const { rid } = await created.json();
	const path = `/repos/${rid}/branchStatus`;

	const first = await userContext.run(alice, () => commitToBranch(rid, "master", "seed", new Map([["a.txt", "one\n"]])));
	await createBranch(rid, "feature", first.hash);
	const second = await userContext.run(alice, () => commitToBranch(rid, "feature", "branch-status-secret", new Map([["a.txt", "two\n"]])));

	const status = await (await call(alice, "GET", path)).json();
	expect(Object.keys(status).sort()).toEqual(["refs/heads/feature", "refs/heads/master"]);
	expect(status["refs/heads/master"].hash).toBe(first.hash);
	expect(status["refs/heads/feature"]).toMatchObject({ hash: second.hash, committer: { date: second.committer.date } });
	expect(Date.now() - new Date(status["refs/heads/feature"].committer.date).valueOf()).toBeLessThan(3_600_000);
	expect(status["refs/heads/feature"].files).toBeUndefined();

	const foreign = await call(bob, "GET", path);
	expect([403, 404]).toContain(foreign.status);
	expect(await foreign.text()).not.toContain("branch-status-secret");
});
