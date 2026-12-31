import { expect, test } from "bun:test";
import comments, { upgradeCommentsSubscription } from "../services/comments";

const call = async (
	method: string,
	path: string,
	payload: unknown = {},
	headers?: Record<string, string>,
) => {
	const url = new URL(`http://localhost/comments/api${path}`);
	const response = await comments.handle({
		req: new Request(url, { method, headers }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const add = async (rid: string, text: string, locator?: string) =>
	(
		await (
			await call("POST", `/${rid}/comments`, {
				content: { text },
				locator,
				channels: [],
			})
		).json()
	).comment;

test("by-id returns a map keyed by comment id", async () => {
	const rid = `ri.test.${crypto.randomUUID()}`;
	const a = await add(rid, "one");
	await add(rid, "two");
	const body = await (
		await call("PUT", `/${rid}/comments/by-id`, { commentIds: [a.id, "nope"] })
	).json();
	expect(Object.keys(body.comments)).toEqual([a.id]);
	expect(body.comments[a.id].content.text).toBe("one");
});

test("counts return totals and per locator counts keyed by rid", async () => {
	const rid = `ri.test.${crypto.randomUUID()}`;
	await add(rid, "a", "l1");
	await add(rid, "b", "l1");
	await add(rid, "c", "l2");
	const body = await (
		await call("POST", "/comments/counts", {
			resources: [
				{ rid, locator: "l1" },
				{ rid, locator: "l2" },
				{ rid, locator: "l3" },
			],
		})
	).json();
	expect(body.responses[rid]).toEqual({
		totalCount: 3,
		locatorCounts: { l1: 2, l2: 1, l3: 0 },
	});
	const bare = await (
		await call("POST", "/comments/counts", { resources: [{ rid }] })
	).json();
	expect(bare.responses[rid].totalCount).toBe(3);
});

test("bulk update patches context and resolves comments", async () => {
	const rid = `ri.test.${crypto.randomUUID()}`;
	const a = await add(rid, "one");
	const b = await add(rid, "two");
	const response = await call(
		"PUT",
		`/${rid}/comments`,
		{
			requests: {
				[a.id]: { context: { resolved: true } },
				[b.id]: {
					content: { text: "two edited" },
					context: { resolved: true },
				},
			},
		},
		{ "on-behalf-of": "user-bulk" },
	);
	expect(response.status).toBe(200);
	const body = await response.json();
	expect(body.comments[a.id].context).toEqual({ resolved: true });
	expect(body.comments[a.id].lastModifiedBy.userId).toBe("user-bulk");
	expect(body.comments[b.id].content.text).toBe("two edited");
	const unresolved = await (
		await call(
			"PUT",
			`/${rid}/comments/${a.id}`,
			{ context: { resolved: false } },
			{ "on-behalf-of": "user-single" },
		)
	).json();
	expect(unresolved.comment.context).toEqual({ resolved: false });
	expect(unresolved.comment.lastModifiedBy.userId).toBe("user-single");
	expect(unresolved.comment.content.text).toBe("one");
	const page = await (
		await call("POST", "/comments/page-v2", { resourceId: rid })
	).json();
	expect(page.comments[0].context).toEqual({ resolved: false });
});

test("bulk update validates ids and bodies", async () => {
	const rid = `ri.test.${crypto.randomUUID()}`;
	const a = await add(rid, "one");
	expect(
		(
			await call("PUT", `/${rid}/comments`, {
				requests: { missing: { context: {} } },
			})
		).status,
	).toBe(404);
	expect(
		(
			await call("PUT", `/${rid}/comments`, {
				requests: { [a.id]: { content: { text: " " } } },
			})
		).status,
	).toBe(400);
	expect(
		(await call("PUT", `/${rid}/comments`, { requests: { [a.id]: {} } }))
			.status,
	).toBe(400);
});

test("deprecated routes answer with comments", async () => {
	const rid = `ri.test.${crypto.randomUUID()}`;
	await add(rid, "one", "l1");
	await add(rid, "two");
	const all = await (await call("GET", `/${rid}/comments`)).json();
	expect(all.comments).toHaveLength(2);
	const url = new URL(`http://localhost/comments/api/${rid}/comments?locator=l1`);
	const filtered = await comments.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect((await filtered?.json()).comments).toHaveLength(1);
	const batch = await (
		await call("POST", "/comments/batch", { requests: [{ resourceId: rid }] })
	).json();
	expect(batch.responses[0].response.comments).toHaveLength(2);
	const page = await (
		await call("POST", "/comments/page", { resourceId: rid, pageSize: 1 })
	).json();
	expect(page.comments).toHaveLength(1);
	expect(page.nextPageToken).toBe(1);
});

const waitFor = async (check: () => boolean) => {
	for (let i = 0; i < 100 && !check(); i += 1) await Bun.sleep(20);
};

test("websocket subscribers receive create, update, reaction and delete events", async () => {
	const rid = `ri.test.${crypto.randomUUID()}`;
	const other = `ri.test.${crypto.randomUUID()}`;
	const server = Bun.serve({
		port: 0,
		websocket: {
			open: (ws) => (ws.data as { open: (w: unknown) => void }).open(ws),
			message: () => undefined,
			close: (ws) => (ws.data as { close: (w: unknown) => void }).close(ws),
		},
		fetch: (req, srv) => upgradeCommentsSubscription(req, srv),
	});
	const connect = async (resourceId: string) => {
		const frames: { type: string; [k: string]: any }[] = [];
		const ws = new WebSocket(
			`ws://localhost:${server.port}/?resourceId=${resourceId}`,
		);
		ws.onmessage = (event) => frames.push(JSON.parse(String(event.data)));
		await new Promise((resolve) => {
			ws.onopen = resolve;
		});
		return { ws, frames };
	};
	try {
		const a = await connect(rid);
		const b = await connect(other);
		const comment = await add(rid, "hello");
		await call("PUT", `/${rid}/comments/${comment.id}`, {
			content: { text: "hello again" },
		});
		await call("POST", `/${rid}/comments/${comment.id}/reactions`, {
			reaction: "👍",
		});
		await call("DELETE", `/${rid}/comments/${comment.id}/reactions/👍`);
		await call("DELETE", `/${rid}/comments/${comment.id}`);
		await waitFor(() => a.frames.length >= 5);
		expect(a.frames.map((f) => f.type)).toEqual([
			"created",
			"updated",
			"reactionAdded",
			"reactionDeleted",
			"deleted",
		]);
		expect(a.frames[0].created.comment.id).toBe(comment.id);
		expect(a.frames[1].updated.comment.content.text).toBe("hello again");
		expect(a.frames[2].reactionAdded.comment.reactions["👍"]).toHaveLength(1);
		expect(a.frames[4].deleted.commentId).toBe(comment.id);
		expect(b.frames).toEqual([]);
		a.ws.close();
		b.ws.close();
	} finally {
		server.stop(true);
	}
});

test("delete is a 204 with no body and tolerates unknown ids", async () => {
	const rid = `ri.test.${crypto.randomUUID()}`;
	const a = await add(rid, "one");
	const response = await call("DELETE", `/${rid}/comments/${a.id}`);
	expect(response.status).toBe(204);
	expect(await response.text()).toBe("");
	expect((await call("DELETE", `/${rid}/comments/${a.id}`)).status).toBe(204);
});
