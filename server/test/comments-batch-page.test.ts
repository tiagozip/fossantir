import { expect, test } from "bun:test";
import comments, { type Comment } from "../services/comments";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/comments/api${path}`);
	const response = await comments.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

for (const path of ["/comments/batch/page", "/comments/batch/page-v2"]) {
	test(`${path} paginates and isolates resources and locators`, async () => {
		const resourceId = `ri.test.${crypto.randomUUID()}`;
		const other = `ri.test.${crypto.randomUUID()}`;
		for (const [rid, text, locator] of [
			[resourceId, "first", "a"],
			[resourceId, "second", "a"],
			[resourceId, "unmatched", "b"],
			[other, "other resource", "a"],
		])
			await call(`/${rid}/comments`, { content: { text }, locator });
		const requests = [
			{ resourceId, locator: "a", pageSize: 1 },
			{ resourceId: other, pageSize: 10 },
		];
		const first = await call(path, { requests });
		expect(first.responses[0].request).toEqual(requests[0]);
		expect(first.responses[0].response.comments.map((c: Comment) => c.content.text)).toEqual(["first"]);
		expect(first.responses[0].response.totalCommentCount).toBe(2);
		expect(first.responses[0].response.nextPageToken).toBe(1);
		expect(first.responses[1].response.comments[0].content.text).toBe("other resource");
		const second = await call(path, {
			requests: [{ ...requests[0], nextPageToken: 1 }],
		});
		expect(second.responses[0].response.comments[0].content.text).toBe("second");
		expect(second.responses[0].response.nextPageToken).toBeNull();
	});
}
