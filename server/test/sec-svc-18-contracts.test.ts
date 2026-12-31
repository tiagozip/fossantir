import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let carol: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
	return { status: response.status, body: await response.json() };
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `ct-alice-${suffix}`, isAdmin: false });
	const c = await createUser({ username: `ct-carol-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `ct-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	carol = as(c);
	bob = as(b);
	setOrganizationMembers(createOrganization(`ct-a-${suffix}`).rid, [a.id, c.id]);
	setOrganizationMembers(createOrganization(`ct-b-${suffix}`).rid, [b.id]);
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("contract metadata by api name stays inside the creator's organization", async () => {
	const apiName = `ctContract${suffix}`;
	const created = await call(alice, "POST", "/function-registry/api/contracts", { apiName, note: "alice-contract-note" });
	expect(created.status).toBe(200);
	const path = `/function-registry/api/contracts/${apiName}/metadata/by-api-name`;
	const own = await call(alice, "GET", path);
	expect(own.body.metadata.note).toBe("alice-contract-note");
	const colleague = await call(carol, "GET", path);
	expect(colleague.body.metadata.rid).toBe(created.body.contractRid);
	const foreign = await call(bob, "GET", path);
	expect(JSON.stringify(foreign.body)).not.toContain("alice-contract-note");
	expect(foreign.body.metadata).toBeUndefined();
	const direct = await call(bob, "POST", "/function-registry/api/contracts/batch/metadata", { contractRids: [created.body.contractRid] });
	expect(JSON.stringify(direct.body)).not.toContain("alice-contract-note");
});
