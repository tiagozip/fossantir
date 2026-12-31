import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";
import { enrollmentRid } from "../lib/workspace-settings-store";

const routes = [
	"/network-egress-policies/can-administer-network",
	"/network-egress-policies/can-create-network-policy-approval-requests/{enrollmentRid}",
	"/network-egress-policies/check-access",
	"/network-egress-policies/configuration-state/{enrollment}",
	"/network-egress-policies/create",
	"/network-egress-policies/create-disapproved-policy-approval-request",
	"/network-egress-policies/description",
	"/network-egress-policies/disapprove/{networkPolicyRid}",
	"/network-egress-policies/egress-policies",
	"/network-egress-policies/enrollment/{enrollmentRid}",
	"/network-egress-policies/enrollment/project/{projectRid}",
	"/network-egress-policies/force-delete/{policyRid}",
	"/network-egress-policies/get-batch",
	"/network-egress-policies/get-or-create-bucket-policies",
	"/network-egress-policies/get-policies-for-agents",
	"/network-egress-policies/get-policy-approval-requests-batch",
	"/network-egress-policies/global/enrollment/{enrollmentRid}",
	"/network-egress-policies/revocation",
	"/network-egress-policies/rpm-egress-policies",
	"/network-egress-policies/transport-protocol",
	"/network-egress-policies/update-permissions",
	"/network-egress-policies/v2/create-pending-approval",
	"/network-egress-policies/v2/enrollment/{enrollmentRid}",
	"/network-egress-policies/v2/enrollment/project/{projectRid}",
	"/network-egress-policies/v2/get-batch",
	"/network-egress-policies/v2/get-full-batch",
];
const visited = new Set<string>();

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, input: unknown = {}) => {
	const route = routes.find((template) => new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(`/network-egress-policies${path}`));
	expect(route).toBeDefined();
	visited.add(route!);
	const fullPath = `/resource-policy-manager/api/network-egress-policies${path}`;
	const url = new URL(`http://localhost${fullPath}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(input),
	});
	const response = await dispatch(req, url, fullPath);
	expect(response?.status).toBe(200);
	return { status: response!.status, body: await response!.json() };
};

test("egress policy creation, batch reads, revisions, enrollment filtering and deletion", async () => {
	const enrollment = enrollmentRid;
	await kvGet("network-egress-policies", "policies");
	await kvSet("network-egress-policies", "policies", {});
	expect((await call("POST", "/can-administer-network", { resources: ["ri.compass.main.folder.proj-demo"] })).body).toBe(true);
	expect((await call("POST", "/can-administer-network", { resources: ["missing"] })).body).toBe(false);
	expect((await call("GET", `/can-create-network-policy-approval-requests/${enrollment}`)).body).toBe(true);
	const settings = await kvGet<any>("workspace-settings", "state");
	await kvSet("workspace-settings", "state", { scopes: { [`enrollment:${enrollment}`]: { networkPolicyApprovalRequests: { value: false } } } });
	expect((await call("GET", `/can-create-network-policy-approval-requests/${enrollment}`)).body).toBe(false);
	await kvSet("workspace-settings", "state", settings ?? {});
	expect((await call("GET", "/can-create-network-policy-approval-requests/unknown")).body).toBe(false);
	expect((await call("GET", `/configuration-state/${enrollment}`)).body).toMatchObject({ configured: false, policyCount: 0 });
	const created = await call("POST", "/create", { enrollment, projectRids: ["project-a"], address: { type: "host", host: "example.test" }, description: "initial" });
	expect(created.status).toBe(200);
	const rid = created.body.rid;
	expect((await kvGet<Record<string, any>>("network-egress-policies", "policies"))?.[rid].address.host).toBe("example.test");
	expect((await call("GET", `/configuration-state/${enrollment}`)).body).toMatchObject({ configured: true, policyCount: 1, pendingCount: 0 });
	expect((await call("POST", "/enrollment/unknown", {})).body).toEqual([]);
	expect((await call("POST", "/get-batch", [rid, "unknown"])).body[rid].description).toBe("initial");
	expect((await call("POST", "/v2/get-batch", { networkPolicyRids: [rid] })).body[rid].address.host).toBe("example.test");
	expect((await call("POST", "/check-access", { policyRids: [rid, "missing"] })).body).toMatchObject({ [rid]: { canView: true, canEdit: true }, missing: { canView: false } });
	await call("POST", "/description", { networkPolicyRid: rid, description: "revised" });
	await call("POST", "/transport-protocol", { policyRid: rid, transportProtocol: "UDP" });
	await call("POST", "/update-permissions", { policyRid: rid, permissions: { viewerRoleGrants: ["team"] } });
	expect((await call("POST", "/v2/get-full-batch", [rid])).body[rid]).toMatchObject({ description: "revised", transportProtocol: "UDP", permissions: { viewerRoleGrants: ["team"] } });
	expect((await call("POST", `/enrollment/${enrollment}`, { includeInactive: false })).body.map((p: any) => p.rid)).toContain(rid);
	expect((await call("POST", `/v2/enrollment/${enrollment}`, {})).body.map((p: any) => p.rid)).toContain(rid);
	expect((await call("GET", `/global/enrollment/${enrollment}`)).body.map((p: any) => p.rid)).toContain(rid);
	expect((await call("GET", "/egress-policies")).body.map((p: any) => p.rid)).toContain(rid);
	expect((await call("GET", "/rpm-egress-policies")).body.map((p: any) => p.rid)).toContain(rid);
	expect((await call("POST", "/enrollment/project/project-a", {})).body.map((p: any) => p.rid)).toContain(rid);
	expect((await call("POST", "/v2/enrollment/project/project-a", {})).body.map((p: any) => p.rid)).toContain(rid);
	expect((await call("POST", "/enrollment/project/project-b", {})).body.map((p: any) => p.rid)).not.toContain(rid);
	expect((await call("POST", "/v2/enrollment/project/project-b", {})).body.map((p: any) => p.rid)).not.toContain(rid);
	const pending = await call("POST", "/v2/create-pending-approval", { enrollment, projectRids: ["project-a"], address: { type: "host", host: "pending.test" } });
	for (const path of ["/enrollment/project/project-a", "/v2/enrollment/project/project-a"]) {
		expect((await call("POST", path)).body.map((p: any) => p.rid)).not.toContain(pending.body.rid);
		expect((await call("POST", path, { includeInactive: true })).body.map((p: any) => p.rid)).toContain(pending.body.rid);
	}
	for (const [method, path] of [["POST", `/enrollment/${enrollment}`], ["POST", `/v2/enrollment/${enrollment}`], ["GET", `/global/enrollment/${enrollment}`], ["GET", "/egress-policies"], ["GET", "/rpm-egress-policies"]]) {
		expect((await call(method, path)).body.map((p: any) => p.rid)).not.toContain(pending.body.rid);
	}
	expect((await call("POST", `/enrollment/${enrollment}`, { includeInactive: true })).body.map((p: any) => p.rid)).toContain(pending.body.rid);
	expect((await call("POST", "/get-policy-approval-requests-batch", [pending.body.rid])).body[pending.body.rid].status).toBe("PENDING_APPROVAL");
	expect((await call("POST", "/get-policy-approval-requests-batch", [pending.body.rid])).body[pending.body.rid].approvalRequestRid).toStartWith("ri.approvals.main.task-request.");
	expect((await kvGet<Record<string, any>>("approvals", "tasks"))?.[pending.body.approvalRequestRid]?.request.networkPolicy).toBe(pending.body.rid);
	await call("POST", `/disapprove/${pending.body.rid}`);
	expect((await call("POST", "/get-policy-approval-requests-batch", [pending.body.rid])).body[pending.body.rid].status).toBe("DISAPPROVED_AND_CLOSED");
	expect((await kvGet<Record<string, any>>("approvals", "tasks"))?.[pending.body.approvalRequestRid]?.status).toBe("DISAPPROVED_AND_CLOSED");
	const requested = await call("POST", "/create-disapproved-policy-approval-request", { networkPolicyRid: pending.body.rid, approvalRequestTitle: "please reconsider" });
	expect(requested.body.rid).not.toBe(pending.body.approvalRequestRid);
	expect(requested.body.networkPolicy).toMatchObject({ rid: pending.body.rid, approvalState: "PENDING" });
	expect((await call("POST", "/get-policy-approval-requests-batch", [pending.body.rid])).body[pending.body.rid]).toEqual({ status: "PENDING_APPROVAL", approvalRequestRid: requested.body.rid });
	expect((await call("GET", `/configuration-state/${enrollment}`)).body).toMatchObject({ policyCount: 2, pendingCount: 1 });
	for (const payload of [{ enrollment: "unknown", buckets: ["reports"] }, { enrollment, buckets: [42] }]) {
		const url = new URL("http://localhost/resource-policy-manager/api/network-egress-policies/get-or-create-bucket-policies");
		const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }), url, url.pathname);
		expect(response?.status).toBe(400);
	}
	const bucket = await call("POST", "/get-or-create-bucket-policies", { enrollment, buckets: ["reports"] });
	const sameBucket = await call("POST", "/get-or-create-bucket-policies", { enrollment, buckets: ["reports"] });
	expect(sameBucket.body[0].rid).toBe(bucket.body[0].rid);
	await call("POST", "/revocation", { policyRid: bucket.body[0].rid, revoked: true });
	const replacementBucket = await call("POST", "/get-or-create-bucket-policies", { enrollment, buckets: ["reports"] });
	expect(replacementBucket.body[0].rid).not.toBe(bucket.body[0].rid);
	const agent = await call("POST", "/create", { enrollment, address: { type: "host", host: "agent.test" }, network: { type: "agent", agent: { agentIds: ["agent-1"] } } });
	const pendingAgent = await call("POST", "/v2/create-pending-approval", { enrollment, address: { type: "host", host: "pending-agent.test" }, network: { type: "agent", agent: { agentIds: ["agent-1"] } } });
	const agents = (await call("POST", "/get-policies-for-agents", { agentIds: ["agent-1"] })).body.map((p: any) => p.rid);
	expect(agents).toContain(agent.body.rid);
	expect(agents).not.toContain(pendingAgent.body.rid);
	expect((await call("POST", "/get-policies-for-agents", { agentIds: ["other"] })).body).toEqual([]);
	await call("POST", "/revocation", { policyRid: rid, revoked: true });
	expect((await call("POST", `/enrollment/${enrollment}`)).body.map((p: any) => p.rid)).not.toContain(rid);
	expect((await call("POST", `/v2/enrollment/${enrollment}`, { includeInactive: true })).body.map((p: any) => p.rid)).toContain(rid);
	await call("DELETE", `/force-delete/${rid}`);
	expect((await call("POST", "/get-batch", [rid])).body).toEqual({});
	expect((await call("POST", "/check-access", [rid])).body[rid]).toEqual({ canView: false, canImport: false, canEdit: false });
	expect([...visited].sort()).toEqual([...routes].sort());
});

test("invalid policy edits leave existing values unchanged", async () => {
	const created = (await call("POST", "/create", { enrollment: enrollmentRid, address: { type: "host", host: "validation.test" }, description: "original", transportProtocol: "TCP", permissions: { viewers: ["team"] } })).body;
	for (const [path, value] of [
		["/description", { description: 42 }],
		["/revocation", { revoked: "false" }],
		["/transport-protocol", {}],
		["/update-permissions", {}],
	] as const) {
		const url = new URL(`http://localhost/resource-policy-manager/api/network-egress-policies${path}`);
		const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ policyRid: created.rid, ...value }) }), url, url.pathname);
		expect(response?.status).toBe(400);
	}
	expect((await call("POST", "/get-batch", [created.rid])).body[created.rid]).toMatchObject({ description: "original", transportProtocol: "TCP", permissions: { viewers: ["team"] }, isRevoked: false });
});

test("bucket policies are shared with connectivity network policy operations", async () => {
	const request = async (path: string, body: unknown) => {
		const url = new URL(`http://localhost/ai-fde/api${path}`);
		const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), url, url.pathname);
		expect(response.status).toBe(200);
		return response.json();
	};
	const bucket = `egress-${crypto.randomUUID()}`;
	const created = (await call("POST", "/get-or-create-bucket-policies", { enrollment: enrollmentRid, buckets: [bucket] })).body[0];
	const other = await request("/network-policies/buckets", { enrollmentRid, buckets: [bucket] });
	expect(other[0].rid).toBe(created.rid);
	const secondBucket = `connectivity-${crypto.randomUUID()}`;
	const second = (await request("/network-policies/buckets", { enrollmentRid, buckets: [secondBucket] }))[0];
	const retrieved = (await call("POST", "/get-or-create-bucket-policies", { enrollment: enrollmentRid, buckets: [secondBucket] })).body[0];
	expect(retrieved.rid).toBe(second.rid);
});
