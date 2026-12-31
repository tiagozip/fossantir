import { afterAll, beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { kvGet, kvSet } from "../db";

const plain: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "egress-plain", isAdmin: false, roles: [] };
const builder: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "egress-builder", isAdmin: false, roles: ["organization-administrator"] };

const call = async (user: CurrentUser, method: string, path: string, input?: unknown) => {
	const full = `/resource-policy-manager/api/network-egress-policies${path}`;
	const url = new URL(`http://localhost${full}`);
	const req = new Request(url, {
		method,
		headers: input === undefined ? undefined : { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	return userContext.run(user, async () => (await dispatch(req, url, full)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	await loadServices();
	await kvSet("network-egress-policies", "policies", {});
});

afterAll(async () => {
	await kvSet("network-egress-policies", "policies", {});
});

test("a plain user cannot create an approved egress policy to an arbitrary destination", async () => {
	const response = await call(plain, "POST", "/create", {
		enrollment: enrollmentRid,
		address: { type: "dns", domain: "attacker.example" },
		description: "exfil",
	});
	expect(response.status).toBe(403);
	const policies = (await kvGet<Record<string, unknown>>("network-egress-policies", "policies")) ?? {};
	expect(Object.keys(policies)).toHaveLength(0);
});

test("an admin can create, revise and force-delete an egress policy", async () => {
	const created = await (await call(builder, "POST", "/create", {
		enrollment: enrollmentRid,
		address: { type: "dns", domain: "partner.example" },
		description: "sanctioned",
	})).json();
	expect(created.approvalState).toBe("APPROVED");
	const rid = created.rid as string;

	const tamper = await call(plain, "POST", "/revocation", { policyRid: rid, isRevoked: true });
	expect(tamper.status).toBe(403);
	expect((await call(plain, "POST", `/disapprove/${encodeURIComponent(rid)}`)).status).toBe(403);
	expect((await call(plain, "DELETE", `/force-delete/${encodeURIComponent(rid)}`)).status).toBe(403);

	const stored = (await kvGet<Record<string, { approvalState: string; isRevoked: boolean }>>("network-egress-policies", "policies")) ?? {};
	expect(stored[rid].approvalState).toBe("APPROVED");
	expect(stored[rid].isRevoked).toBe(false);

	expect((await call(builder, "POST", "/revocation", { policyRid: rid, isRevoked: true })).status).toBe(200);
	expect((await call(builder, "DELETE", `/force-delete/${encodeURIComponent(rid)}`)).status).toBe(200);
	const after = (await kvGet<Record<string, unknown>>("network-egress-policies", "policies")) ?? {};
	expect(after[rid]).toBeUndefined();
});

test("a plain user may still file a pending approval request", async () => {
	const response = await call(plain, "POST", "/v2/create-pending-approval", {
		enrollment: enrollmentRid,
		address: { type: "dns", domain: "requested.example" },
		description: "please approve",
	});
	expect(response.status).toBe(200);
	expect((await response.json()).approvalState).toBe("PENDING");
});

const policyWith = async (permissions: unknown, name: string) => (await (await call(builder, "POST", "/create", {
	enrollment: enrollmentRid,
	address: { type: "dns", dns: { dnsName: `${name}.example.com`, port: 443 } },
	description: name,
	permissions,
})).json()).rid as string;

test("viewer and importer grants decide which policies a plain user sees", async () => {
	const none = { markings: [], viewerRoleGrants: [], importerRoleGrants: [] };
	const user = { type: "user", user: { id: plain.id } };
	const hidden = await policyWith(none, "hidden");
	const viewed = await policyWith({ ...none, viewerRoleGrants: [user] }, "viewed");
	const imported = await policyWith({ ...none, importerRoleGrants: [user] }, "imported");
	const shared = await policyWith({ ...none, viewerRoleGrants: [{ type: "everyone", everyone: {} }] }, "shared");
	const marked = await policyWith({ ...none, markings: ["unheld-marking"], viewerRoleGrants: [user] }, "marked");
	const all = [hidden, viewed, imported, shared, marked];
	const listed = async (response: Response) => ((await response.json()) as { rid: string }[]).map((policy) => policy.rid).filter((rid) => all.includes(rid)).sort();
	const expected = [viewed, imported, shared].sort();
	expect(await listed(await call(plain, "POST", `/v2/enrollment/${enrollmentRid}`, { includeInactive: true }))).toEqual(expected);
	expect(await listed(await call(plain, "GET", "/egress-policies"))).toEqual(expected);
	expect(Object.keys(await (await call(plain, "POST", "/v2/get-full-batch", all)).json()).sort()).toEqual(expected);
	expect(await (await call(plain, "POST", "/check-access", all)).json()).toEqual({
		[hidden]: { canView: false, canImport: false, canEdit: false },
		[viewed]: { canView: true, canImport: false, canEdit: false },
		[imported]: { canView: true, canImport: true, canEdit: false },
		[shared]: { canView: true, canImport: false, canEdit: false },
		[marked]: { canView: false, canImport: false, canEdit: false },
	});
	await call(builder, "POST", "/update-permissions", { policyRid: viewed, permissions: none });
	expect(await (await call(plain, "POST", "/get-batch", [viewed])).json()).toEqual({});
});

test("only an administrator's approval activates a requested policy", async () => {
	const requested = await (await call(plain, "POST", "/v2/create-pending-approval", {
		enrollment: enrollmentRid,
		address: { type: "dns", dns: { dnsName: "*.partner.example.com", port: 443 } },
		description: "partner",
		permissions: { markings: [], viewerRoleGrants: [], importerRoleGrants: [] },
		approvalRequestTitle: "Partner access",
	})).json();
	const approvals = async (user: CurrentUser, method: string, action: string, input?: unknown) => {
		const path = `/approvals/api/task-requests/${requested.approvalRequestRid}${action}`;
		const url = new URL(`http://localhost${path}`);
		const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) });
		return userContext.run(user, async () => (await dispatch(req, url, path)) ?? new Response(null, { status: 404 }));
	};
	const task = (await kvGet<Record<string, { title: string; subtasks: { id: string }[] }>>("approvals", "tasks"))?.[requested.approvalRequestRid];
	expect(task?.title).toBe("Partner access");
	const decision = { type: "APPROVE", subtasks: task?.subtasks.map(({ id }) => ({ id })) };
	const stateOf = async () => (await (await call(plain, "POST", "/get-batch", [requested.rid])).json())[requested.rid]?.approvalState;
	expect((await approvals(plain, "POST", "/review", decision)).status).toBe(403);
	expect(await stateOf()).toBe("PENDING");
	expect((await approvals(fallbackUser, "POST", "/review", decision)).status).toBe(200);
	const deadline = Date.now() + 10000;
	while ((await stateOf()) !== "APPROVED" && Date.now() < deadline) await Bun.sleep(50);
	expect(await stateOf()).toBe("APPROVED");
	expect((await call(plain, "POST", "/create-disapproved-policy-approval-request", { networkPolicyRid: requested.rid, approvalRequestTitle: "again" })).status).toBe(400);
});

test("a colleague added as reviewer cannot activate a requested policy", async () => {
	const colleague: CurrentUser = { ...plain, id: crypto.randomUUID(), username: "egress-colleague" };
	const requested = await (await call(plain, "POST", "/v2/create-pending-approval", {
		enrollment: enrollmentRid,
		address: { type: "dns", dns: { dnsName: "exfil.example.com", port: 443 } },
		description: "exfil",
	})).json();
	const approvals = async (user: CurrentUser, method: string, action: string, input: unknown) => {
		const path = `/approvals/api/task-requests/${requested.approvalRequestRid}${action}`;
		const url = new URL(`http://localhost${path}`);
		const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
		return userContext.run(user, async () => (await dispatch(req, url, path)) ?? new Response(null, { status: 404 }));
	};
	const stored = async () => (await kvGet<Record<string, { status: string; subtasks: { id: string }[] }>>("approvals", "tasks"))?.[requested.approvalRequestRid];
	expect((await approvals(plain, "POST", "/update-reviewers", [colleague.id])).status).toBe(200);
	const subtasks = (await stored())?.subtasks.map(({ id }) => ({ id }));
	expect((await approvals(colleague, "POST", "/review", { type: "APPROVE", subtasks })).status).toBe(200);
	expect((await approvals(plain, "PUT", "/invoke", {})).status).toBe(409);
	expect((await stored())?.status).toBe("APPROVED");
	expect((await (await call(builder, "POST", "/get-batch", [requested.rid])).json())[requested.rid].approvalState).toBe("PENDING");
});

test("a malformed domain is refused with the error the policy dialog recognises", async () => {
	const response = await call(plain, "POST", "/v2/create-pending-approval", { enrollment: enrollmentRid, address: { type: "dns", dns: { dnsName: "https://bad host/", port: 443 } } });
	expect(response.status).toBe(400);
	expect((await response.json()).errorName).toBe("ResourcePolicyManager:CannotCreateEgressPolicyWithInvalidDomainFormat");
});
