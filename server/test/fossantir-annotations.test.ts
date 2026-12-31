import { expect, test } from "bun:test";
import { fallbackUser } from "../lib/current-user";
import annotations, { parseMentions } from "../services/fossantir-annotations";

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/fossantir/api/annotations${path}`);
	const response = await annotations.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("mentions resolve to known usernames only", () => {
	expect(parseMentions(`hi @${fallbackUser.username} and @nobody-here`)).toEqual(
		[fallbackUser.id],
	);
	expect(parseMentions("mail a@b.com")).toEqual([]);
});

test("threads attach to any object and replies and resolve work", async () => {
	const rid = `ri.test.${crypto.randomUUID()}`;
	const first = await call("POST", `/objects/${rid}/threads`, {
		text: `look @${fallbackUser.username}`,
	});
	expect(first.status).toBe(201);
	const note = await first.json();
	expect(note.mentions).toEqual([fallbackUser.id]);
	const reply = await call("POST", `/objects/${rid}/threads/${note.threadId}`, {
		text: "ok",
	});
	expect(reply.status).toBe(201);
	expect((await call("POST", `/objects/${rid}/threads`, { text: " " })).status).toBe(400);
	await call("PUT", `/objects/${rid}/threads/${note.threadId}/resolve`, {});
	const { threads } = await (await call("GET", `/objects/${rid}`)).json();
	expect(threads).toHaveLength(1);
	expect(threads[0].resolved).toBe(true);
	expect(threads[0].notes.map((entry: { text: string }) => entry.text)).toEqual([
		`look @${fallbackUser.username}`,
		"ok",
	]);
	const mentions = await (await call("GET", "/mentions")).json();
	expect(mentions.notes.some((entry: { id: string }) => entry.id === note.id)).toBe(true);
});

test("briefings assemble objects, maps and notes and share without the token", async () => {
	const rid = `ri.test.${crypto.randomUUID()}`;
	await call("POST", `/objects/${rid}/threads`, { text: "context" });
	expect((await call("POST", "/briefings", { title: "x", items: [{ kind: "bogus" }] })).status).toBe(400);
	const created = await (
		await call("POST", "/briefings", {
			title: "Port status",
			items: [
				{ kind: "note", text: "summary" },
				{ kind: "map", lat: 38.7, lon: -9.1, label: "Lisbon" },
				{ kind: "object", objectRid: rid, title: "Vessel" },
			],
		})
	).json();
	expect(created.items[2].threads[0].notes[0].text).toBe("context");
	const shared = await (await call("GET", `/shared/${created.shareToken}`)).json();
	expect(shared.title).toBe("Port status");
	expect(shared.shareToken).toBeUndefined();
	expect(shared.items).toHaveLength(3);
	const updated = await (await call("PUT", `/briefings/${created.id}`, { title: "Renamed" })).json();
	expect(updated.title).toBe("Renamed");
	const page = await call("GET", "/app");
	expect(await page.text()).toContain("<title>Briefings</title>");
	expect((await call("DELETE", `/briefings/${created.id}`)).status).toBe(204);
	expect((await call("GET", `/shared/${created.shareToken}`)).status).toBe(404);
});
