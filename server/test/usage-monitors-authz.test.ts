import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const enrollmentRid = "ri.resource-policy-manager..resource-management-enrollment.fossantir";
const base = `/usage-aggregator/api/monitor/enrollment/${enrollmentRid}`;

let attacker: CurrentUser;
let admin: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const res = await userContext.run(user, () => dispatch(req, url, url.pathname));
	return res as Response;
};

beforeAll(async () => {
	await loadServices();
	const a = await createUser({ username: `um-attacker-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `um-admin-${suffix}`, isAdmin: true });
	attacker = { id: a.id, username: a.username, displayName: a.username, email: "", isAdmin: false };
	admin = { id: b.id, username: b.username, displayName: b.username, email: "", isAdmin: true };
});

test("a user without enrollment access cannot read or change usage monitors", async () => {
	const created = await call(admin, "POST", `${base}/create`, { name: `budget-${suffix}`, threshold: 100 });
	expect(created.status).toBe(200);
	const monitor = await created.json();

	expect((await call(admin, "GET", base)).status).toBe(200);

	expect((await call(attacker, "GET", base)).status).toBe(403);
	expect((await call(attacker, "POST", base, {})).status).toBe(403);
	expect((await call(attacker, "GET", `${base}/monitor/${monitor.id}`)).status).toBe(403);
	expect((await call(attacker, "GET", `${base}/monitor/${monitor.id}/events`)).status).toBe(403);
	expect((await call(attacker, "POST", `${base}/create`, { name: "spam", threshold: 1 })).status).toBe(403);
	expect((await call(attacker, "POST", `${base}/monitor/${monitor.id}/edit`, { threshold: 999999 })).status).toBe(403);
	expect((await call(attacker, "DELETE", `${base}/monitor/${monitor.id}/delete`)).status).toBe(403);
	expect((await call(attacker, "GET", `/usage-aggregator/api/monitor/enrollment/made-up-${suffix}`)).status).toBe(403);

	const stored = (await kvGet<Array<{ id: string; threshold: number; name: string }>>("usage-monitors", enrollmentRid)) ?? [];
	const kept = stored.find((entry) => entry.id === monitor.id);
	expect(kept?.threshold).toBe(100);
	expect(stored.some((entry) => entry.name === "spam")).toBe(false);

	expect((await call(admin, "DELETE", `${base}/monitor/${monitor.id}/delete`)).status).toBe(204);
});
