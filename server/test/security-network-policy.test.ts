import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { kvGet } from "../db";

const plain: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "np-plain", isAdmin: false, roles: [] };
const admin: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "np-admin", isAdmin: false, roles: ["organization-administrator"] };
const enrollment = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;

const call = async (user: CurrentUser, method: string, path: string, input?: unknown) => {
	const full = `/ai-fde/api${path}`;
	const url = new URL(`http://localhost${full}`);
	const req = new Request(url, {
		method,
		headers: input === undefined ? undefined : { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	return userContext.run(user, async () => (await dispatch(req, url, full)) ?? new Response(null, { status: 404 }));
};

const policiesOf = async () =>
	(await kvGet<Record<string, { approvalState?: string; description?: string }>>("network-egress-policies", "policies")) ?? {};

beforeAll(async () => {
	await loadServices();
});

test("a plain user cannot create a network policy", async () => {
	const response = await call(plain, "POST", "/network-policies", {
		enrollmentRid: enrollment,
		description: "unauthorized route",
		address: { type: "CIDR", address: "0.0.0.0/0" },
	});
	expect(response.status).toBe(403);
	expect(Object.values(await policiesOf()).some((policy) => policy.description === "unauthorized route")).toBe(false);
});

test("a plain user cannot rewrite, disapprove or delete an administrator's policy", async () => {
	const created = await (await call(admin, "POST", "/network-policies", {
		enrollmentRid: enrollment,
		description: "sanctioned route",
		address: { type: "CIDR", address: "10.0.0.0/24" },
	})).json();
	const rid = created.rid as string;
	expect(created.approvalState).toBe("APPROVED");

	for (const [method, path, input] of [
		["POST", `/network-policies/${rid}`, { description: "hijacked" }],
		["POST", `/network-policies/${rid}/disapprove`, {}],
		["PUT", `/network-policies/${rid}/permissions`, { permissions: { canUse: true } }],
		["DELETE", `/network-policies/${rid}`, undefined],
		["PUT", "/network-policies/sync/groups", { groups: [] }],
	] as const) {
		expect((await call(plain, method, path, input)).status).toBe(403);
	}

	const stored = await policiesOf();
	expect(stored[rid].description).toBe("sanctioned route");
	expect(stored[rid].approvalState).toBe("APPROVED");

	expect((await call(admin, "DELETE", `/network-policies/${rid}`)).status).toBe(200);
	expect((await policiesOf())[rid]).toBeUndefined();
});

test("reads stay open so the connectivity screens still render", async () => {
	const response = await call(plain, "GET", `/network-policies/enrollment/${enrollment}`);
	expect(response.status).toBe(200);
	expect(Array.isArray(await response.json())).toBe(true);
});
