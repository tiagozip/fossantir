import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const prefix = "/magritte-coordinator/api/plugin-store";
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let user: CurrentUser;
let pluginId: string;

const call = async (as: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(as, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 200 }));
};

const asUser = (u: { id: string; username: string }, isAdmin: boolean): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin });

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const u = await createUser({ username: `ps-user-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	user = asUser(u, false);
	pluginId = `plugin-${crypto.randomUUID().slice(0, 8)}`;
	const existing = (await kvGet<Record<string, unknown>>("magritte-plugins", "plugins")) ?? {};
	await kvSet("magritte-plugins", "plugins", { ...existing, [pluginId]: { id: pluginId, name: "Shared plugin", agentIds: ["agent-1"] } });
});

afterAll(async () => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	const plugins = (await kvGet<Record<string, unknown>>("magritte-plugins", "plugins")) ?? {};
	delete plugins[pluginId];
	await kvSet("magritte-plugins", "plugins", plugins);
});

test("a non-admin cannot delete, migrate or unassign shared plugins", async () => {
	expect((await call(user, "DELETE", `/plugin/${pluginId}/agent/agent-1`)).status).toBe(403);
	expect((await call(user, "PUT", `/plugin/${pluginId}/migrate`, { parentRid: null })).status).toBe(403);
	expect((await call(user, "DELETE", `/plugin/${pluginId}`)).status).toBe(403);
	const plugins = (await kvGet<Record<string, { agentIds: string[] }>>("magritte-plugins", "plugins")) ?? {};
	expect(plugins[pluginId]).toBeDefined();
	expect(plugins[pluginId].agentIds).toEqual(["agent-1"]);
});

test("a non-admin can still read plugin state", async () => {
	expect((await call(user, "GET", "/plugins/rids")).status).toBe(200);
	expect((await call(user, "GET", `/plugin/${pluginId}/agents`)).status).toBe(200);
});
