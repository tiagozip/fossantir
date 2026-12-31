import { expect, test } from "bun:test";
import { kvGet, kvSet, migrate } from "../db";
import svc from "../services/function-branches";
import { registerSourceFunction } from "../services/function-registry";

const call = async (method: string, path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await svc.handle({ method, path, url, req: new Request(url, { method }), body: async () => payload });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("function branches list membership, rebase and validate version ranges", async () => {
	await migrate();
	const registered = registerSourceFunction({ displayName: "Branch test", source: "export function run() {return 1}", version: "1.0.0" });
	if (!("functionRid" in registered)) throw new Error("registration failed");
	const rid = registered.functionRid;
	const branchRid = `ri.branch-service.main.branch.${crypto.randomUUID()}`;
	const state = await kvGet<{ branches: unknown[]; proposals: unknown[]; deployments: unknown[] }>("branch-service", "state") ?? { branches: [], proposals: [], deployments: [] };
	state.branches.push({ rid: branchRid, state: "OPEN", resourceRids: [rid] });
	await kvSet("branch-service", "state", state);
	const listed = await call("POST", "/ai-fde/api/branch/branches", { functionRid: rid });
	expect(listed.branchRids).toContain(branchRid);
	expect(listed.isPublishedOnMain).toBe(true);
	const request = { functionRid: rid, branchRid };
	const rebased = await call("POST", "/ai-fde/api/branch/batch/rebase", { requests: [request] });
	expect(rebased.results[0].versions).toEqual(["1.0.0"]);
	const validate = await call("PUT", "/ai-fde/api/branch/batch/range/validate", { requests: [{ ...request, range: "^1.0.0" }, { ...request, range: "^2.0.0" }] });
	expect(validate.results.map((r: {valid: boolean}) => r.valid)).toEqual([true, false]);
	const changed = registerSourceFunction({ functionRid: rid, displayName: "Branch test", source: "export function run() {return 2}", version: "2.0.0" });
	expect("functionVersion" in changed).toBe(true);
	expect((await call("PUT", "/ai-fde/api/branch/batch/range/validate", { requests: [{ ...request, range: "^2.0.0" }] })).results[0].valid).toBe(false);
	await call("POST", "/ai-fde/api/branch/batch/rebase", { requests: [request] });
	expect((await call("PUT", "/ai-fde/api/branch/batch/range/validate", { requests: [{ ...request, range: "^2.0.0" }] })).results[0].valid).toBe(true);
});
