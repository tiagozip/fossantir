import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/solution-design/api${path}`);
	const req = new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	return response as Response;
};

test("diagram review stores, paginates and deletes messages per diagram", async () => {
	const diagramId = `ri.solution-design.main.diagram.${crypto.randomUUID()}`;
	const firstRes = await call("POST", `/diagram-review/${diagramId}/message`, {
		role: "USER",
		content: "Review the pipeline edges",
		categoryTags: ["ARCHITECTURE"],
		relatedNodeRids: ["node-1"],
		citations: [],
	});
	expect(firstRes.status).toBe(200);
	const first = (await firstRes.json()).message;
	expect(first.messageId).toBeString();
	const second = (
		await (
			await call("POST", `/diagram-review/${diagramId}/message`, {
				role: "ASSISTANT",
				content: "Consider splitting raw ingest",
				parentMessageId: first.messageId,
				citations: [{ citationId: "c1", url: "https://docs.local" }],
			})
		).json()
	).message;
	expect((await call("GET", `/diagram-review/${diagramId}?pageSize=0`)).status).toBe(400);
	expect((await call("GET", `/diagram-review/${diagramId}?pageToken=invalid`)).status).toBe(400);
	const single = await call("GET", `/diagram-review/${diagramId}/${first.messageId}`);
	expect((await single.json()).message.content).toBe("Review the pipeline edges");
	const page = await (await call("GET", `/diagram-review/${diagramId}?pageSize=1`)).json();
	expect(page.messages).toEqual([first]);
	expect(second.parentMessageId).toBe(first.messageId);
	expect(page.nextPageToken).toBe("1");
	const next = await (await call("GET", `/diagram-review/${diagramId}?pageSize=1&pageToken=${page.nextPageToken}`)).json();
	expect(next.messages.map((item: { messageId: string }) => item.messageId)).toEqual([second.messageId]);
	expect(next.nextPageToken).toBeNull();
	expect((await (await call("GET", `/diagram-review/other-${diagramId}`)).json()).messages).toEqual([]);
	expect((await call("GET", `/diagram-review/other-${diagramId}/${first.messageId}`)).status).toBe(404);
	const stored = await kvGet(`solution-design-review:${diagramId}`, first.messageId);
	expect(stored).toEqual(first);
	expect((await call("DELETE", `/diagram-review/${diagramId}/${first.messageId}`)).status).toBe(204);
	expect((await call("GET", `/diagram-review/${diagramId}/${first.messageId}`)).status).toBe(404);
	const remaining = await (await call("GET", `/diagram-review/${diagramId}`)).json();
	expect(remaining.messages.map((item: { messageId: string }) => item.messageId)).toEqual([second.messageId]);
	expect((await call("DELETE", `/diagram-review/${diagramId}`)).status).toBe(204);
	expect((await (await call("GET", `/diagram-review/${diagramId}`)).json()).messages).toEqual([]);
	expect(await kvGet(`solution-design-review:${diagramId}`, second.messageId)).toBeUndefined();
});
