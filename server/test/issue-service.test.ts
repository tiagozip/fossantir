import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { operationDispatch } from "./operation-dispatch";

const call = async (method: string, path: string, payload?: unknown) => {
	return operationDispatch(method, path.startsWith("/issues/api/") ? path : `/issues/api${path}`, payload);
};

test("issue creation, resource lookup, records and deletion use shared state", async () => {
	const resource = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const first = await call("POST", "/issues/api/issues", { title: "first resource issue", linkedResourceRid: resource });
	expect(first.status).toBe(200);
	expect(first.data.issue.title).toBe("first resource issue");
	const second = await call("POST", "/issues", { title: "second resource issue", linkedResourceRid: resource });
	const unrelated = await call("POST", "/issues", { title: "other resource", linkedResourceRid: "another-resource" });
	const found = await call("POST", "/batch/resources/issues", { resourceRids: [resource, "missing"] });
	expect(found.status).toBe(200);
	expect(found.data[resource].map((issue: { rid: string }) => issue.rid).sort()).toEqual([first.data.rid, second.data.rid].sort());
	expect(found.data.missing).toEqual([]);
	await call("PUT", `/issues/${first.data.rid}`, { status: "CLOSED" });
	const records = await call("GET", `/issues/${first.data.rid}/records?startRecordId=2`);
	expect(records.status).toBe(200);
	expect(records.data.records).toHaveLength(1);
	expect(records.data.records[0].data.statusChanged).toEqual({ previousStatus: "OPEN", newStatus: "CLOSED" });
	const remaining = await call("POST", "/batch/resources/issues", [resource]);
	expect(remaining.data[resource].map((issue: { rid: string }) => issue.rid)).toEqual([second.data.rid]);
	expect((await call("DELETE", `/issues/${first.data.rid}`)).status).toBe(200);
	expect((await call("GET", `/issues/${first.data.rid}`)).status).toBe(404);
	expect((await call("GET", `/issues/${first.data.rid}/records`)).status).toBe(404);
	expect((await call("DELETE", "/batch/issues", { issueRids: [second.data.rid, unrelated.data.rid] })).status).toBe(200);
	expect((await call("POST", "/batch/issues", [first.data.rid, second.data.rid, unrelated.data.rid])).data.issues).toEqual([]);
});

test("AIP feedback creates a retrievable report with lossless feedback records", async () => {
	const payload = { title: "Unexpected AIP answer", description: "Expected a total of 42", sessionRid: "session-one", feedback: { rating: "NEGATIVE", expected: 42 } };
	const result = await call("POST", "/issues/api/create-aip-feedback-report", payload);
	expect(result.status).toBe(200);
	const issue = await call("GET", `/issues/${result.data.rid}`);
	expect(issue.data).toMatchObject({ title: payload.title, description: payload.description });
	const records = await call("GET", `/issues/${result.data.rid}/records`);
	expect(records.data.records).toContainEqual(expect.objectContaining({ type: "AIP_FEEDBACK", data: { type: "aipFeedback", feedback: payload } }));
	const second = await call("POST", "/create-aip-feedback-report", { feedback: "different answer", sessionRid: "session-two" });
	expect(second.data.rid).not.toBe(result.data.rid);
	expect((await call("GET", `/issues/${second.data.rid}`)).data.description).toContain("different answer");
	for (let attempt = 0; attempt < 100; attempt++) {
		const saved = await kvGet<{ issues: Record<string, { title: string }>; records: Record<string, unknown[]> }>("issues", "state");
		if (saved?.records[result.data.rid]?.length === 2) {
			expect(saved.issues[result.data.rid].title).toBe(payload.title);
			return;
		}
		await Bun.sleep(20);
	}
	throw new Error("feedback report was not persisted");
});
