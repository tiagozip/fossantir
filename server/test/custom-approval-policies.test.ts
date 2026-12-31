import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";
import { createPolicy, deactivatePolicy, savePolicies } from "../services/_approval-policies";

beforeAll(loadServices);

const enrollment = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(payload) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("custom policies share the approval engine and persist self-approval settings", async () => {
	const selfPath = `/control-panel/api/custom-approval-policies/enrollment/${enrollment}/set-self-approval-policy`;
	expect((await call("PUT", selfPath, { subtaskType: "Deploy", allowContributorsToSelfApprove: false })).status).toBe(204);
	const self = await (await call("PUT", `/control-panel/api/custom-approval-policies/enrollment/${enrollment}/get-self-approval-policies`, { subtaskTypes: ["Deploy"] })).json();
	expect(self.Deploy.allowContributorsToSelfApprove).toBe(false);
	expect(await kvGet("approvals-self-policies", enrollment)).toEqual({ Deploy: false });
	const otherSelf = await (await call("PUT", `/control-panel/api/custom-approval-policies/enrollment/${enrollment}-other/get-self-approval-policies`, { subtaskTypes: ["Deploy"] })).json();
	expect(otherSelf.Deploy.allowContributorsToSelfApprove).toBe(true);
	const created = await (await call("POST", `/control-panel/api/custom-approval-policies/${enrollment}`, { subtaskType: "Deploy", approvalRequirements: { type: "principal", principal: { principals: [{ type: "USER", userId: "alice" }], mode: { type: "minApprovers", minApprovers: { minApprovals: 1 } } } } })).json();
	expect(created.contextParam.values).toEqual([enrollment]);
	expect(created.approvalRequirements.principal.contributorsCanApprove).toBe(false);
	const unrelated = createPolicy({subtaskType: "Deploy", contextParam: {param: "resourceRid", values: [enrollment], includeDescendants: false}});
	await savePolicies();
	expect((await call("POST", `/control-panel/api/custom-approval-policies/${enrollment}`, {subtaskType: "Deploy", approvalRequirements: []})).status).toBe(400);
	const listed = await (await call("GET", `/control-panel/api/custom-approval-policies/${enrollment}`)).json();
	expect(listed).toHaveLength(1);
	expect((await call("DELETE", `/control-panel/api/custom-approval-policies/enrollment/${enrollment}/policy/${unrelated.policyRid}`)).status).toBe(404);
	expect(listed.map((entry: { policyRid: string }) => entry.policyRid)).toContain(created.policyRid);
	const updated = await (await call("PUT", `/control-panel/api/custom-approval-policies/enrollment/${enrollment}/policy/${created.policyRid}`, { approvalRequirements: { type: "principal", principal: { principals: [{ type: "USER", userId: "bob" }], mode: { type: "allPrincipals" } } } })).json();
	expect(updated.version).toBe(2);
	expect(updated.approvalRequirements.principal.principals[0].userId).toBe("bob");
	expect(await (await call("GET", `/control-panel/api/custom-approval-policies/${enrollment}-other`)).json()).toEqual([]);
	expect((await call("PUT", `/control-panel/api/custom-approval-policies/enrollment/${enrollment}-other/policy/${created.policyRid}`, { approvalRequirements: {} })).status).toBe(404);
	const reloaded = await (await call("GET", `/control-panel/api/custom-approval-policies/${enrollment}`)).json();
	expect(reloaded[0].approvalRequirements.principal.principals[0].userId).toBe("bob");
	expect((await call("PUT", selfPath, { subtaskType: "Deploy", allowContributorsToSelfApprove: true })).status).toBe(204);
	const changedSelf = await (await call("PUT", `/control-panel/api/custom-approval-policies/enrollment/${enrollment}/get-self-approval-policies`, { subtaskTypes: ["Deploy", "Other"] })).json();
	expect(changedSelf.Deploy.allowContributorsToSelfApprove).toBe(true);
	expect(changedSelf.Other.allowContributorsToSelfApprove).toBe(true);
	const changedPolicies = await (await call("GET", `/control-panel/api/custom-approval-policies/${enrollment}`)).json();
	expect(changedPolicies[0].approvalRequirements.principal.contributorsCanApprove).toBe(true);
	expect(changedPolicies[0].approvalRequirements.principal.principals[0].userId).toBe("bob");
	expect((await call("DELETE", `/control-panel/api/custom-approval-policies/enrollment/${enrollment}/policy/${created.policyRid}`)).status).toBe(204);
	expect(await (await call("GET", `/control-panel/api/custom-approval-policies/${enrollment}`)).json()).toEqual([]);
	const remainingSelf = await call("PUT", `/control-panel/api/custom-approval-policies/enrollment/${enrollment}/get-self-approval-policies`, { subtaskTypes: ["Deploy"] });
	expect(remainingSelf.status).toBe(200);
	expect(await remainingSelf.json()).toEqual({ Deploy: { subtaskType: "Deploy", allowContributorsToSelfApprove: true } });
	deactivatePolicy(unrelated.policyRid);
	await savePolicies();
});
