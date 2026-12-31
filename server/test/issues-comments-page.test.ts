import { expect, test } from "bun:test";
import { operationDispatch } from "./operation-dispatch";

test("legacy issue comments page reads the shared thread in order across pages", async () => {
	const issue = await operationDispatch("POST", "/issues/api/issues", { title: "comment thread" });
	expect(issue.status).toBe(200);
	const issueRid = issue.data.rid;
	const create = async (text: string) => {
		const response = await operationDispatch("PUT", `/issues/api/comments/issues/${issueRid}/comment`, { content: { text } });
		expect(response.status).toBe(200);
		return response.data.comment.id as string;
	};
	const first = await create("first note");
	const second = await create("second note");
	const read = async (input: Record<string, unknown> = {}) => {
		const result = await operationDispatch("POST", "/issues/api/comments/comments/page", { issueRid, sortOrder: "NEWEST_TO_OLDEST", pageSize: 1, ...input });
		expect(result.status).toBe(200);
		return result.data;
	};
	const page = await read();
	expect(page.comments.map((comment: { id: string }) => comment.id)).toEqual([second]);
	expect(page.totalCommentCount).toBe(2);
	expect(page.nextPageToken).toBe("1");
	const last = await read({ nextPageToken: page.nextPageToken });
	expect(last.comments.map((comment: { id: string }) => comment.id)).toEqual([first]);
	expect(last.nextPageToken).toBeNull();
	const removed = await operationDispatch("DELETE", `/comments/api/${issueRid}/comments/${second}`);
	expect(removed.status).toBe(204);
	const changed = await read();
	expect(changed.totalCommentCount).toBe(1);
	expect(changed.comments[0].id).toBe(first);
	await operationDispatch("DELETE", `/comments/api/${issueRid}/comments/${first}`);
	await operationDispatch("DELETE", `/issues/api/issues/${issueRid}`);
});
