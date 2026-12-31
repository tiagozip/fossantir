import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const paths = {
	create: "/foundry-evals/api/feedback-loop/create",
	get: "/foundry-evals/api/feedback-loop/get",
	update: "/foundry-evals/api/feedback-loop/update",
	"batch-get": "/foundry-evals/api/feedback-loop/batch-get",
	"get-for-target": "/foundry-evals/api/feedback-loop/get-for-target",
};
const call = async (action: keyof typeof paths, payload: object, status = 200) => {
	const path = paths[action];
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
	const result = await dispatch(req, url, path);
	expect(result?.status).toBe(status);
	return result?.json();
};

test("feedback loop updates move target membership and preserve identity", async () => {
	const first = { type: "logic", logic: { rid: "logic-a", functionId: crypto.randomUUID() } };
	const second = { type: "logic", logic: { rid: "logic-b", functionId: crypto.randomUUID() } };
	const create = await call("create", { name: "Review", parentRid: "parent", feedbackLoop: { executionTargets: [{ locator: first }] } });
	const original = create.success;
	const rid = original.feedbackLoop.rid;
	expect(original.version).toBe(1);
	expect(await call("get", { rid })).toEqual(original);
	expect(await call("get-for-target", { target: first })).toEqual({ feedbackLoops: [original] });
	const next = (await call("update", { rid, version: 1, feedbackLoop: { executionTargets: [{ locator: second }] } })).success;
	expect(next.version).toBe(2);
	expect(next.feedbackLoop.executionTargets).toEqual([{ locator: second }]);
	await call("update", { rid, version: 1, feedbackLoop: { executionTargets: [] } }, 409);
	expect(await call("batch-get", { rids: [rid, "missing"] })).toEqual({ feedbackLoops: [next] });
	expect(await call("get-for-target", { target: first })).toEqual({ feedbackLoops: [] });
	expect(await call("get-for-target", { target: { logic: { functionId: second.logic.functionId, rid: second.logic.rid }, type: "logic" } })).toEqual({ feedbackLoops: [next] });
	expect(await call("get-for-target", { target: { type: "logic", logic: { rid: second.logic.rid } } })).toEqual({ feedbackLoops: [] });
	const peer = (await call("create", { name: "Peer review", parentRid: "parent", feedbackLoop: { executionTargets: [{ locator: second }] } })).success;
	expect(await call("batch-get", { feedbackLoopRids: [peer.feedbackLoop.rid, rid, "missing", rid] })).toEqual({ feedbackLoops: [peer, next] });
	expect(await call("batch-get", { feedbackLoopRids: [] })).toEqual({ feedbackLoops: [] });
	const failure = await call("update", { rid, version: 2, feedbackLoop: { executionTargets: [{}] } });
	expect(failure).toMatchObject({ type: "failure", failure: { configErrors: [{ type: "generic", generic: { errorCode: "INVALID_ARGUMENT" } }] } });
	expect(await call("get", { feedbackLoopRid: rid })).toEqual(next);
	expect((await call("get", { rid: `missing-${crypto.randomUUID()}` }, 404)).errorCode).toBe("NOT_FOUND");
	await call("update", { rid, version: 2, name: "", feedbackLoop: { executionTargets: [] } }, 400);
	expect(await call("get", { rid })).toEqual(next);
	expect(await call("get", { rid: peer.feedbackLoop.rid })).toEqual(peer);
	const renamed = (await call("update", { rid, version: 2, name: "Renamed review", feedbackLoop: { executionTargets: [] } })).success;
	expect(renamed.feedbackLoop).toMatchObject({ rid, parentRid: "parent", name: "Renamed review" });
	expect(renamed.version).toBe(3);
	expect(await call("get-for-target", { target: second })).toEqual({ feedbackLoops: [peer] });
	expect(await call("get", { rid })).toEqual(renamed);
});

test("concurrent feedback loop updates commit only one matching version", async () => {
	const created = (await call("create", { name: "Concurrent review", parentRid: "parent", feedbackLoop: { executionTargets: [] } })).success;
	const rid = created.feedbackLoop.rid;
	const update = async (name: string) => {
		const path = paths.update;
		const url = new URL(path, "http://localhost");
		const response = await dispatch(new Request(url, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ rid, version: 1, name, feedbackLoop: { executionTargets: [] } }),
		}), url, path);
		expect(response).toBeDefined();
		return { status: response!.status, body: await response!.json() };
	};
	const results = await Promise.all([update("First reviewer"), update("Second reviewer")]);
	expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
	const winner = results.find((result) => result.status === 200)!.body.success;
	expect(winner.version).toBe(2);
	expect(await call("get", { rid })).toEqual(winner);
	expect(await call("batch-get", { rids: [rid] })).toEqual({ feedbackLoops: [winner] });
});
