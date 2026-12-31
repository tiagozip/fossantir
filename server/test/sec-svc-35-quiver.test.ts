import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.qv-a-${suffix}`;
const projectB = `ri.compass.main.folder.qv-b-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

let alice: CurrentUser;
let bob: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown, pad = 0) => {
	const url = new URL(`http://localhost${path}`);
	const text = data === undefined ? undefined : JSON.stringify(pad ? { ...(data as object), padding: "x".repeat(pad) } : data);
	const req = new Request(url, {
		method,
		headers: text === undefined ? {} : { "content-type": "application/json", "content-length": String(text.length) },
		body: text,
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	alice = as(await createUser({ username: `qv-alice-${suffix}`, isAdmin: false }));
	bob = as(await createUser({ username: `qv-bob-${suffix}`, isAdmin: false }));
	const time = new Date().toISOString();
	for (const [rid, owner] of [[projectA, alice], [projectB, bob]] as const) {
		resources.push({ rid, name: rid.split(".").pop() as string, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: time, updatedAt: time });
		state.roleGrants[rid] = [{ role: "compass:manage", principal: { type: "USER", id: owner.id } }];
	}
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const value = JSON.stringify({ appEntityStore: { note: "alice private analysis" } });

test("a quiver analysis cannot be created inside a folder the caller cannot write, even with a large body", async () => {
	for (const pad of [0, 1_100_000]) {
		const response = await call(bob, "POST", "/quiver/api/analysis/v1/create", { value, name: `planted-${pad}`, parentRid: projectA }, pad);
		expect(response.status).toBeGreaterThanOrEqual(400);
	}
	expect(resources.some((resource) => resource.parent === projectA && resource.name.startsWith("planted-"))).toBe(false);
});

test("a quiver analysis cannot be overwritten through a body analysisRid with a large body", async () => {
	const created = await call(alice, "POST", "/quiver/api/analysis/v1/create", { value, name: "alice analysis", parentRid: projectA });
	expect(created.status).toBe(200);
	const { rid } = await created.json();
	const own = await call(bob, "POST", `/quiver/api/analysis/v1/update/${projectB}`, { value: JSON.stringify({ hijacked: true }), analysisRid: rid }, 1_100_000);
	expect(own.status).toBeGreaterThanOrEqual(400);
	const read = await call(alice, "GET", `/quiver/api/analysis/v1/state/${rid}`);
	expect(await read.text()).not.toContain("hijacked");
});

test("a quiver state is only readable and extendable by callers who can access its analysis", async () => {
	const created = await call(alice, "POST", "/quiver/api/analysis/v1/create", { value, name: "alice state", parentRid: projectA });
	const { rid, stateId } = await created.json();
	const mine = await call(alice, "GET", `/quiver/api/state/v1/${stateId}`);
	expect(mine.status).toBe(200);
	expect(await mine.text()).toContain("alice private analysis");
	const stolen = await call(bob, "GET", `/quiver/api/state/v1/${stateId}`);
	expect(stolen.status).toBeGreaterThanOrEqual(400);
	expect(await stolen.text()).not.toContain("alice private analysis");
	const translated = await call(bob, "POST", `/quiver/api/state/v1/getTranslatedState/${stateId}`, {});
	expect(translated.status).toBeGreaterThanOrEqual(400);
	const saved = await call(bob, "POST", `/quiver/api/state/v1/saveTranslatedState/${stateId}`, { stateValue: { value: JSON.stringify({ derived: true }) } });
	expect(saved.status).toBeGreaterThanOrEqual(400);
	expect(rid).toBeTruthy();
});
