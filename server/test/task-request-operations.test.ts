import { expect, test } from "bun:test";
import "./setup";
import { kvGet, migrate } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { me } from "../lib/store";
import approvals from "../services/approvals";

await migrate();

const response = async (method: string, suffix: string, data: unknown = {}, headers = {}) => {
	const path = `/approvals/api${suffix}`;
	const url = new URL(path, "http://localhost");
	const result = await approvals.handle({ path, url, method, req: new Request(url, { method, headers }), body: async () => data });
	if (!result) throw new Error(`Unhandled ${method} ${path}`);
	return result;
};
const call = async (method: string, suffix: string, data: unknown = {}, headers = {}) => {
	const result = await response(method, suffix, data, headers);
	expect(result.status).toBe(200);
	return result.json();
};
const reviewer = { ...fallbackUser, id: "operations-reviewer", isAdmin: true };
const review = (rid: string, type: string, version = "1") => userContext.run(reviewer, () => call("POST", `/task-requests/${rid}/review`, { type, subtasks: [{ id: "one", version }] }));

const create = () => call("POST", "/task-requests/create", { taskType: "external:test", request: { title: "original", target: "input" }, subtasks: [{ id: "one", version: "1" }] });

test("delegated creation preserves creator and request, including in batches", async () => {
	const single = await call("POST", "/task-requests/create-on-behalf-of", { taskType: "external:test", request: { title: "delegated" } }, { "On-Behalf-Of": "delegate-one" });
	expect(single.creator).toBe("delegate-one");
	expect(single.request).toEqual({ title: "delegated" });
	const batch = await call("PUT", "/task-requests/batch/create-on-behalf-of", { requests: [
		{ onBehalfOf: "delegate-two", taskRequest: { taskType: "external:test", request: { title: "wrapped" } } },
		{ taskType: "external:test", request: { title: "direct" } },
	] });
	expect(batch.map((task: any) => task.creator)).toEqual(["delegate-two", me.id]);
	expect(batch.map((task: any) => task.request.title)).toEqual(["wrapped", "direct"]);
	const persisted = await kvGet<Record<string, any>>("approvals", "tasks");
	expect(persisted?.[single.taskRid].creator).toBe("delegate-one");
	expect(persisted?.[batch[0].taskRid].request.title).toBe("wrapped");
	const forbidden = await userContext.run({ ...reviewer, isAdmin: false }, () => response("POST", "/task-requests/create-on-behalf-of", {}, { "On-Behalf-Of": "another" }));
	expect(forbidden.status).toBe(403);
});

test("checkpoints and dismissals persist, versioning resets reviews and archives their previous state", async () => {
	const task = await create();
	const rid = task.taskRid;
	const checkpoint = await call("POST", `/task-requests/${rid}/checkpoints`, { subtaskToInteractionRid: { one: "ri.checkpoints.main.interaction.test" } });
	expect(checkpoint.subtasks[0].checkpointInteractionRid).toBe("ri.checkpoints.main.interaction.test");
	expect((await call("GET", `/task-requests/${rid}`)).checkpoints).toEqual(checkpoint.checkpoints);
	expect((await response("POST", `/task-requests/${rid}/checkpoints`, { subtaskToInteractionRid: { absent: "bad" } })).status).toBe(400);
	await review(rid, "DISAPPROVE");
	expect((await call("GET", `/task-requests/${rid}`)).status).toBe("DISAPPROVED");
	expect((await response("POST", `/task-requests/${rid}/dismiss-disapprovals`, { expectedRequestVersion: "0" })).status).toBe(409);
	const dismissed = await call("POST", `/task-requests/${rid}/dismiss-disapprovals`, { expectedRequestVersion: "1", reason: "resolved" });
	expect(dismissed.status).toBe("PENDING_APPROVAL");
	expect(dismissed.subtasks[0].reviews[0].active).toBe(false);
	await review(rid, "APPROVE");
	const updated = await call("PUT", `/task-requests/${rid}/version/create`, { expectedRequestVersion: "1", title: "revised", request: { target: "new" }, subtasks: [{ id: "one" }] });
	expect(updated.version).toBe("2");
	expect(updated.creator).toBe(task.creator);
	expect(updated.status).toBe("PENDING_APPROVAL");
	expect(updated.subtasks[0].reviews).toEqual([]);
	expect(updated.subtasks[0].checkpointInteractionRid).toBeUndefined();
	expect(updated.versionHistory[0].subtasks[0].reviews).toHaveLength(2);
	expect(updated.versionHistory[0].request.target).toBe("input");
	expect(updated.request).toEqual({ target: "new" });
	const versions = await call("PUT", "/task-requests/batch/version", { taskRids: [rid, "missing"] });
	expect(Object.keys(versions)).toEqual([rid]);
	expect(versions[rid]).toEqual({ taskRid: rid, version: "2", subtasks: updated.subtasks });
	expect((await response("PUT", `/task-requests/${rid}/version/create`, { expectedRequestVersion: "1" })).status).toBe(409);
	await review(rid, "APPROVE", "1");
	expect((await call("PUT", `/task-requests/${rid}/refresh`)).status).toBe("PENDING_APPROVAL");
	await review(rid, "APPROVE", "2");
	expect((await call("PUT", `/task-requests/${rid}/refresh`)).status).toBe("APPROVED");
	const persisted = await kvGet<Record<string, any>>("approvals", "tasks");
	expect(persisted?.[rid].version).toBe("2");
	expect(persisted?.[rid].status).toBe("APPROVED");
});

test("refresh re-evaluates existing reviews against changed approval requirements", async () => {
	const target = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const policy = await call("POST", "/policy/task/create", { subtaskType: "external:test", contextParam: { param: "rid", values: [target] }, approvalRequirements: { type: "principal", principal: { principals: [{ type: "user", user: reviewer.id }], mode: { type: "minApprovals", minApprovals: { minApprovals: 1 } } } } });
	const task = await call("POST", "/task-requests/create", { taskType: "external:test", request: { target }, subtasks: [{ id: "one", version: "1" }] });
	await review(task.taskRid, "APPROVE");
	expect((await call("GET", `/task-requests/${task.taskRid}`)).status).toBe("APPROVED");
	await call("POST", `/policy/task/update/${policy.policyRid}`, { approvalRequirements: { type: "principal", principal: { principals: [{ type: "user", user: reviewer.id }, { type: "user", user: "another-reviewer" }], mode: { type: "minApprovals", minApprovals: { minApprovals: 2 } } } } });
	const refreshed = await call("PUT", `/task-requests/${task.taskRid}/refresh`);
	expect(refreshed.status).toBe("PENDING_APPROVAL");
	expect(refreshed.subtasks[0].approvalStatus).toBe("PENDING");
});

test("asynchronous callbacks record failures and complete approved requests idempotently", async () => {
	const { taskRid } = await create();
	expect((await response("PUT", `/task-requests/${taskRid}/invoke-async-callback`, { success: true })).status).toBe(409);
	await review(taskRid, "APPROVE");
	const failed = await call("PUT", `/task-requests/${taskRid}/invoke-async-callback`, { success: false, error: "temporary", expectedRequestVersion: "1" });
	expect(failed.status).toBe("APPROVED");
	expect(failed.invocationResult.error).toBe("temporary");
	const succeeded = await call("PUT", `/task-requests/${taskRid}/invoke-async-callback`, { success: true, result: { applied: 2 }, expectedRequestVersion: "1" });
	expect(succeeded.status).toBe("APPROVED_AND_COMPLETED");
	expect(succeeded.invocationResult.result.applied).toBe(2);
	const duplicate = await call("PUT", `/task-requests/${taskRid}/invoke-async-callback`, { success: false });
	expect(duplicate.invocationResult).toEqual(succeeded.invocationResult);
	expect((await kvGet<Record<string, any>>("approvals", "tasks"))?.[taskRid].status).toBe("APPROVED_AND_COMPLETED");
});
