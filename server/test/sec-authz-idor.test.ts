import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
const admin = { cookie: "" };
const alice = { id: "", cookie: "" };
const bob = { id: "", cookie: "" };

const req = (u: { cookie: string }, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie: u.cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_authz_idor", { FOSSANTIR_ENFORCE_AUTHZ: "1" });
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "root", displayName: "Root", password: "root password 1" }),
	});
	admin.cookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	for (const [u, name] of [[alice, "alice"], [bob, "bob"]] as const) {
		await req(admin, "POST", "/fossantir/api/admin/users", { username: name, displayName: name, password: `${name} password 1` });
		u.cookie = (await login(origin, name, `${name} password 1`)).cookie;
		u.id = (await req(u, "GET", "/multipass/api/me").then((r) => r.json())).id;
	}
}, 200000);
afterAll(() => server?.stop());

const createProject = async () => {
	const response = await req(alice, "POST", "/compass/api/hierarchy/projects", {
		name: `p-${crypto.randomUUID().slice(0, 8)}`,
		namespaceRid: "ri.compass.main.folder.0",
	});
	expect(response.status).toBe(200);
	const body = await response.json();
	return (body.resource?.rid ?? body.rid) as string;
};

const grantsOn = async (user: { cookie: string }, rid: string) => {
	const response = await req(user, "POST", "/compass/api/roles", [rid]);
	if (response.status !== 200) return undefined;
	const body = await response.json();
	return body.resourceRolesResultMap?.[rid]?.grants as Array<{ role: string; principal: { id: string } }> | undefined;
};

test("an editor cannot grant themselves manage on another user's project", async () => {
	const rid = await createProject();
	const share = await req(alice, "POST", `/compass/api/roles/v2/${rid}`, {
		grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:edit", principal: { type: "USER", id: bob.id } } }],
	});
	expect(share.status).toBe(200);
	const write = await req(bob, "PUT", `/compass/api/resources/${rid}/touch`);
	expect(write.status).not.toBe(403);

	for (const [path, body] of [
		[`/compass/api/roles/v2/${rid}`, { grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: bob.id } } }] }],
		[`/compass/api/roles/${rid}`, { grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: bob.id } } }] }],
		["/compass/api/roles/v2/bulk", { updates: [{ rid, grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: bob.id } } }] }] }],
		[`/compass/api/hierarchy/projects/${rid}`, { roleGrantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: bob.id } } }] }],
	] as const) {
		const response = await req(bob, "POST", path, body);
		expect(response.status).toBe(403);
	}
	const grants = (await grantsOn(alice, rid)) ?? [];
	expect(grants.filter((g) => g.principal.id === bob.id).map((g) => g.role)).toEqual(["compass:edit"]);
});

test("agent engine sessions refuse another user's reads, writes and deletes", async () => {
	const created = await req(alice, "POST", "/agent-engine/api/sessions", {
		agentLocator: { type: "agentDefinition", agentDefinition: { agentDefinitionRid: "ri.agent-engine.main.definition.x" } },
		settings: { secret: "ALICE-SESSION" },
	});
	expect(created.status).toBe(200);
	const sessionId = (await created.json()).id as string;
	const listed = await req(bob, "GET", `/agent-engine/api/sessions/${alice.id}/created`).then((r) => r.json());
	expect(listed.sessions).toContain(sessionId);
	const own = await req(alice, "GET", `/agent-engine/api/sessions/${sessionId}/snapshots/latest`);
	expect(await own.text()).toContain("ALICE-SESSION");
	for (const [method, tail, body] of [
		["GET", "snapshots/latest", undefined],
		["PUT", "snapshot", {}],
		["PUT", "settings", { secret: "BOB" }],
		["PUT", "cancel", {}],
		["DELETE", "", undefined],
	] as const) {
		const response = await req(bob, method, `/agent-engine/api/sessions/${sessionId}${tail ? `/${tail}` : ""}`, body);
		expect(`${method} ${tail} ${response.status}`).toBe(`${method} ${tail} 404`);
	}
	const after = await req(alice, "GET", `/agent-engine/api/sessions/${sessionId}/snapshots/latest`);
	expect(after.status).toBe(200);
	const text = await after.text();
	expect(text).toContain("ALICE-SESSION");
	expect(text).not.toContain("BOB");
});
