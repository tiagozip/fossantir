import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

let owner: CurrentUser;
let attacker: CurrentUser;
let peer: CurrentUser;
let admin: CurrentUser;
let moduleRid = "";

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
	return userContext.run(
		user,
		async () => (await dispatch(req, url, decodeURIComponent(url.pathname))) ?? new Response("{}", { status: 404 }),
	);
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const a = await createUser({ username: `ws-owner-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `ws-attacker-${suffix}`, isAdmin: false });
	const c = await createUser({ username: `ws-peer-${suffix}`, isAdmin: false });
	const d = await createUser({ username: `ws-admin-${suffix}`, isAdmin: true });
	peer = as(c);
	admin = { ...as(d), isAdmin: true };
	owner = as(a);
	attacker = as(b);
	const orgA = createOrganization(`ws-org-a-${suffix}`);
	const orgB = createOrganization(`ws-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id, c.id, d.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	const folder = `ri.compass.main.folder.ws-${suffix}`;
	const now = new Date().toISOString();
	resources.push({
		rid: folder,
		name: `ws-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: a.id,
		createdAt: now,
		updatedAt: now,
	});
	const created = await call(owner, "POST", "/carbon-server/api/modules/v2", {
		parentFolderRid: folder,
		defaultName: `secret-${suffix}`,
	});
	moduleRid = ((await created.json()) as { module: { rid: string } }).module.rid;
}, 60000);

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const doubleEncoded = (rid: string) => rid.replaceAll(".", "%252e");

test("another organization's module stays unreadable through a percent-encoded rid", async () => {
	const plain = await call(attacker, "POST", `/carbon-server/api/modules/v2/${moduleRid}/versions-latest`, {});
	expect(plain.status).toBe(404);
	const encoded = await call(
		attacker,
		"POST",
		`/carbon-server/api/modules/v2/${doubleEncoded(moduleRid)}/versions-latest`,
		{},
	);
	expect(encoded.status).toBe(404);
	expect(await encoded.text()).not.toContain(`secret-${suffix}`);
});

test("another organization's module stays unwritable through a percent-encoded rid", async () => {
	const definition = { widgets: {}, variableDefinitions: {} };
	const metadata = { title: { type: "static", static: "stolen" } };
	const plain = await call(attacker, "PUT", `/carbon-server/api/modules/v2/${moduleRid}`, { definition, metadata });
	expect(plain.status).toBe(404);
	const encoded = await call(attacker, "PUT", `/carbon-server/api/modules/v2/${doubleEncoded(moduleRid)}`, {
		definition,
		metadata,
	});
	expect(encoded.status).toBe(404);
	const own = await call(owner, "POST", `/carbon-server/api/modules/v2/${moduleRid}/versions-latest`, {});
	expect(own.status).toBe(200);
	const body = (await own.json()) as { module: { metadata: { tabTitle: string } } };
	expect(body.module.metadata.tabTitle).toBe(`secret-${suffix}`);
});

test("kiosk sessions can only be revoked or fed tokens by the user who opened them", async () => {
	const grant = await call(owner, "POST", `/carbon-server/api/modules/${moduleRid}/session-grant/0.0.1`, {
		sessionName: "wall screen",
	});
	expect(grant.status).toBe(200);
	const { kioskModeSessionId } = (await grant.json()) as { kioskModeSessionId: string };
	const revoked = await call(peer, "POST", `/carbon-server/api/modules/revoke-session/${kioskModeSessionId}`, {});
	expect(revoked.status).toBe(404);
	const stored = await call(
		peer,
		"POST",
		`/carbon-server/api/modules/${moduleRid}/store-token/${kioskModeSessionId}`,
		{ token: "stolen" },
	);
	expect(stored.status).not.toBe(200);
	const refreshed = await call(
		owner,
		"POST",
		`/carbon-server/api/modules/${moduleRid}/refresh-session/${kioskModeSessionId}`,
		{},
	);
	expect(((await refreshed.json()) as { kioskRefreshResult: string }).kioskRefreshResult).toBe(
		"SUCCESS_VALID_AND_REFRESHED",
	);
	const own = await call(owner, "POST", `/carbon-server/api/modules/revoke-session/${kioskModeSessionId}`, {});
	expect(own.status).toBe(200);
});

test("kiosk session history only lists the caller's sessions unless the caller is an admin", async () => {
	const grant = await call(owner, "POST", `/carbon-server/api/modules/${moduleRid}/session-grant/0.0.1`, {
		sessionName: "private wall screen",
	});
	const { kioskModeSessionId } = (await grant.json()) as { kioskModeSessionId: string };
	const history = async (user: CurrentUser) => {
		const response = await call(
			user,
			"POST",
			"/carbon-server/api/workshop-control-panel/kiosk-mode/ri.multipass..organization.0000/session-history",
			{},
		);
		const body = (await response.json()) as { values: Array<{ kioskModeSessionId: string }> };
		return body.values.map((value) => value.kioskModeSessionId);
	};
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "0";
	try {
		expect(await history(peer)).not.toContain(kioskModeSessionId);
		expect(await history(owner)).toContain(kioskModeSessionId);
		expect(await history(admin)).toContain(kioskModeSessionId);
	} finally {
		process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	}
});
