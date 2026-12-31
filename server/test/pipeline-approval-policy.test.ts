import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });
const call = async (method: string, path: string, body?: unknown) => {
 const url = new URL(`http://localhost/ai-fde/api${path}`);
 const response = await dispatch(new Request(url, { method, headers: {"content-type": "application/json"}, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
 return {status: response?.status, value: await response?.json()};
};

test("policy changes persist and migration previews do not modify policy", async () => {
 const rid = `ri.eddie.main.pipeline.${crypto.randomUUID()}`;
 const policy = {type: "editors", editors: {minimumApprovals: 2}};
 const set = await call("POST", `/${rid}/approval-policy`, {policy});
 expect(set.status).toBe(200);
 expect(set.value.policy).toEqual(policy);
 expect(set.value.policyRidAndVersion.version).toBe(1);
 expect((await call("GET", `/${rid}/approval-policy`)).value.policy).toEqual(policy);
 const preview = await call("POST", `/${rid}/approval-policy/test-policy-migration`, {policy: {type: "none", none: {}}, policyRidAndVersion: set.value.policyRidAndVersion});
 expect(preview.status).toBe(200);
 expect(preview.value.type).toBe("valid");
 expect(preview.value.requiresApproval).toBe(false);
 expect((await call("GET", `/${rid}/approval-policy`)).value.policy).toEqual(policy);
 const stalePreview = await call("POST", `/${rid}/approval-policy/test-policy-migration`, {policy, policyRidAndVersion: {...set.value.policyRidAndVersion, version: 99}});
 expect(stalePreview.status).toBe(200);
 expect(stalePreview.value.type).toBe("invalid");
 const next = await call("POST", `/${rid}/approval-policy`, {policy: {type: "none", none: {}}, policyRidAndVersion: set.value.policyRidAndVersion});
 expect(next.status).toBe(200);
 expect(next.value.policyRidAndVersion.version).toBe(2);
 expect((await call("POST", `/${rid}/approval-policy`, {policy, policyRidAndVersion: set.value.policyRidAndVersion})).status).toBe(409);
 const saved = await kvGet<{pipelines: Record<string, {approvalPolicy: unknown}>}>("eddie", "pipeline-state");
 expect(saved?.pipelines[rid].approvalPolicy).toEqual({type: "none", none: {}});
});
