import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources, schemas } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const typeId = `ov-a-${suffix}`;
const project = `ri.compass.main.folder.${typeId}`;
const dataset = `ri.foundry.main.dataset.${typeId}`;
const base = `/hubble-server/api/object-views/v8/configuration/${typeId}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

const config = (title: string) => ({ tabs: [{ id: "t", metadata: { title } }], panels: [], objectSetPanels: [], fullWidthView: false });

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `ov-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `ov-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`ov-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`ov-org-b-${suffix}`).rid, [b.id]);
	const now = new Date().toISOString();
	resources.push({ rid: project, name: typeId, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: typeId, type: "dataset", parent: project, createdBy: a.id, createdAt: now, updatedAt: now });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: true }] });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("another organization cannot read or rewrite an object type's object view", async () => {
	const stored = await call(alice, "PUT", `${base}/store-config`, { config: config("alice view") });
	expect(stored.status).toBe(200);
	const read = async (user: CurrentUser) => (await (await call(user, "POST", `${base}/load-latest-config`, {})).json()).config?.configuration?.tabs?.[0]?.metadata?.title;
	expect(await read(alice)).toBe("alice view");
	expect(await read(bob)).not.toBe("alice view");
	expect([403, 404]).toContain((await call(bob, "PUT", `${base}/store-config`, { config: config("defaced") })).status);
	expect([403, 404]).toContain((await call(bob, "PUT", `${base}/1/publish`, {})).status);
	expect([403, 404]).toContain((await call(bob, "PUT", `${base}/1/description`, { description: "defaced" })).status);
	expect([403, 404]).toContain((await call(bob, "PUT", `${base}/publish-by-default`, false)).status);
	expect([403, 404]).toContain((await call(bob, "PUT", `/hubble-server/api/object-views/v8/configuration/${typeId}/rebase/ri.branch.x`, { expectedVersionOnMain: 1, config: config("defaced") })).status);
	expect(await read(alice)).toBe("alice view");
	expect((await call(alice, "PUT", `${base}/1/description`, { description: "fine" })).status).toBe(204);
});
