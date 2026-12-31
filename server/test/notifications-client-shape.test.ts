import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

beforeAll(loadServices);

const base = "/notifications/api";

test("inbox reads carry the fields the notification list renders", async () => {
	const user = await newUser("inbox-shape");
	const created = await (await call(user, "POST", `${base}/notifications`, { type: "compass:share", arguments: { a: 1 }, safeArguments: { b: 2 }, isPinned: true })).json();
	const expected = {
		id: created.id,
		notification: {
			notificationType: "compass:share",
			author: user.id,
			timestamp: created.notification.created.time,
			state: { pinned: true, revoked: false },
			arguments: { a: 1 },
			safeEmailXmlMetadataArguments: { b: 2 },
			channels: [],
			attachments: [],
		},
	};
	for (const [method, path] of [["GET", "/notifications/latest?pageLimit=20"], ["GET", "/notifications/pinned/latest?limit=5"], ["POST", "/notifications/acknowledge?limit=5"]]) {
		const page = await (await call(user, method, `${base}${path}`)).json();
		expect(page.values).toHaveLength(1);
		expect(page.values[0]).toMatchObject(expected);
	}
});

test("notification state updates accept the state the client holds and stay with their owner", async () => {
	const user = await newUser("inbox-state");
	const other = await newUser("inbox-other");
	const { id } = await (await call(user, "POST", `${base}/notifications`, { type: "compass:share" })).json();
	expect((await call(other, "PUT", `${base}/notifications/${id}/state`, { pinned: true, revoked: true })).status).toBe(404);
	expect((await call(user, "PUT", `${base}/notifications/${id}/state`, { pinned: true, revoked: false })).status).toBe(200);
	const pinned = await (await call(user, "GET", `${base}/notifications/pinned/latest`)).json();
	expect(pinned.values.map((item: { id: string }) => item.id)).toEqual([id]);
	await call(user, "PUT", `${base}/notifications/${id}/state`, { pinned: true, revoked: true });
	expect((await (await call(user, "GET", `${base}/notifications/latest`)).json()).values).toEqual([]);
});
