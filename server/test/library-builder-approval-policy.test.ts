import { expect, test } from "bun:test";
import policy from "../services/library-builder-approval-policy";

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	return policy.handle({ url, path: url.pathname, method, req: new Request(url), body: async () => input });
};

test("library approval policies persist and reject stale revisions", async () => {
	const path = `/${crypto.randomUUID()}/library-approval-policy/v1`;
	const first = await (await call("POST", path, { policy: { type: "required", reviewers: ["alice"] } })).json();
	expect(first.policy.reviewers).toEqual(["alice"]);
	const loaded = await (await call("GET", path)).json();
	expect(loaded.policyRidAndVersion).toEqual(first.policyRidAndVersion);
	const second = await (await call("POST", path, { policy: { type: "required", reviewers: ["bob"] }, policyRidAndVersion: first.policyRidAndVersion })).json();
	expect(second.policy.reviewers).toEqual(["bob"]);
	expect(second.policyRidAndVersion.version).toBe(2);
	expect((await call("POST", path, { policy: {}, policyRidAndVersion: first.policyRidAndVersion })).status).toBe(409);
});
