import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.sec20-ai-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let mallory: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	alice = as(await createUser({ username: `sec20-ai-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `sec20-ai-mallory-${suffix}`, isAdmin: false }));
	const orgA = createOrganization(`sec20-ai-a-${suffix}`);
	const orgB = createOrganization(`sec20-ai-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [alice.id]);
	setOrganizationMembers(orgB.rid, [mallory.id]);
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `sec20-ai-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: alice.id } }];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("an artifact import follows the access of its foundry namespace", async () => {
	const created = await call(alice, "PUT", "/artifact-import/create", { foundryNamespaceRid: project, gothamNamespaceRid: "remote" });
	expect(created.status).toBe(200);
	const rid = (await created.json()).artifactImportRid as string;

	expect((await call(mallory, "GET", `/artifact-import/${rid}`)).status).toBe(404);
	expect((await call(mallory, "PUT", `/artifact-import/${rid}/pause`)).status).toBe(404);
	expect((await call(mallory, "PUT", "/artifact-import/update-config", { artifactImportRid: rid, config: { x: 1 } })).status).toBe(404);
	expect((await call(mallory, "DELETE", `/artifact-import/${rid}`)).status).toBe(404);

	const own = await call(alice, "GET", `/artifact-import/${rid}`);
	expect(own.status).toBe(200);
	const item = await own.json();
	expect(item.status).toBe("ENABLED");
	expect(item.config).toEqual({ classificationMarkings: [] });
	expect((await call(alice, "DELETE", `/artifact-import/${rid}`)).status).toBe(200);
});

test("an unconfined attacker cannot reach another user's import either", async () => {
	const created = await call(alice, "PUT", "/artifact-import/create", { foundryNamespaceRid: project, gothamNamespaceRid: "remote" });
	const rid = (await created.json()).artifactImportRid as string;
	const nobody = as(await createUser({ username: `sec20-ai-nobody-${suffix}`, isAdmin: false }));
	const peek = await call(nobody, "GET", `/artifact-import/${rid}`);
	expect([403, 404]).toContain(peek.status);
	const listed = await call(nobody, "GET", `/artifact-import/${project}/all`);
	expect([403, 404]).toContain(listed.status);
	expect((await call(alice, "DELETE", `/artifact-import/${rid}`)).status).toBe(200);
});
