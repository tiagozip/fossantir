import { expect, test } from "bun:test";
import { migrate } from "../db/index";
await migrate();
import { userContext, fallbackUser } from "../lib/current-user";
import notifications, { addNotification, notificationResolvers, pushNotification } from "../services/notifications";
import gateway from "../services/graphql-gateway";

test("notifications persistence and counting", async () => {
    await userContext.run(fallbackUser, async () => {
        const reqBody = async (data = {}) => data;
        const mockCtx = (path: string, method: string = "GET", body: any = {}) => ({
            path: `/notifications/api${path}`,
            url: new URL(`http://localhost/notifications/api${path}`),
            method,
            req: new Request(`http://localhost/notifications/api${path}`, { method }),
            body: async () => body,
        });

        await addNotification(fallbackUser.id, "build2:build-succeeded", { buildRid: "test" });
        console.log("added notif");

        const countRes = await notifications.handle(mockCtx("/notifications/unread-count"));
        console.log("got count");
        expect(countRes?.status).toBe(200);
        const countData = await countRes?.json();
        expect(countData.count).toBeGreaterThan(0);

        const listRes = await notifications.handle(mockCtx("/notifications"));
        expect(listRes?.status).toBe(200);
        const listData = await listRes?.json();
        expect(listData.values.length).toBeGreaterThan(0);
        
        const added = listData.values.find((n: any) => n.notification.arguments.buildRid === "test");
        expect(added).toBeDefined();
        expect(added.acknowledged).toBe(false);

        const markRes = await notifications.handle(mockCtx("/notifications/mark-read", "POST", { ids: [added.id] }));
        expect(markRes?.status).toBe(200);
        
        const listResAfter = await notifications.handle(mockCtx("/notifications"));
        const listDataAfter = await listResAfter?.json();
        const addedAfter = listDataAfter.values.find((n: any) => n.id === added.id);
        expect(addedAfter.acknowledged).toBe(true);

		await addNotification(fallbackUser.id, "compass:share", {});
		const resolvers = notificationResolvers(() => null, () => null);
		const gqlList = resolvers.notifications({});
		expect(gqlList.values.length).toBeGreaterThan(0);
		const shareNotif = gqlList.values.find((n: any) => n.notification.type === "compass:share" && n.acknowledged === false);
		expect(shareNotif).toBeDefined();
		
		const ackRes = resolvers.acknowledgeNotificationsV2({ ids: [shareNotif.id] });
		expect(ackRes.length).toBe(1);
		expect(ackRes[0].acknowledged).toBe(true);
    });
});

test("Conjure notifications create, pin, update and acknowledge state", async () => {
	await userContext.run(fallbackUser, async () => {
		const call = async (method: string, path: string, input: any = {}) => {
			const fullPath = path.startsWith("/notifications/api/") ? path : `/notifications/api${path}`;
			const response = await notifications.handle({ path: fullPath.split("?")[0], url: new URL(`http://localhost${fullPath}`), method, req: new Request(`http://localhost${fullPath}`), body: async () => input });
			expect(response?.status).toBe(200);
			return response!.json();
		};
		const created = await call("POST", "/notifications/api/notifications", { type: "test:conjure", isPinned: true, arguments: { value: 7 } });
		expect(created.notification.arguments.value).toBe(7);
		expect((await call("GET", "/notifications/pinned/latest?notificationTypes=test:conjure&limit=2")).values.map((item: any) => item.id)).toContain(created.id);
		const updated = await call("PUT", `/notifications/${created.id}/state`, { isPinned: false, acknowledged: true });
		expect(updated.acknowledged).toBe(true);
		expect((await call("GET", "/notifications/api/acknowledged")).additions).toContain(created.id);
		await call("PUT", "/notifications/api/acknowledged", { removals: [created.id] });
		expect((await call("GET", "/notifications/api/acknowledged")).additions).not.toContain(created.id);
		const acknowledged = await call("POST", "/notifications/api/notifications/acknowledge?limit=1");
		expect(acknowledged.values[0].id).toBe(created.id);
		expect(acknowledged.values[0].acknowledged).toBe(true);
	});
});

test("notification subscription delivers live over sse", async () => {
	await userContext.run(fallbackUser, async () => {
		const query =
			"subscription NotificationSubscription($userId: String!) { userNotifications(userId: $userId) { id _id acknowledged __typename notification { id type __typename } } }";
		const res = await gateway.handle({
			path: "/graphql-gateway/api/graphql",
			url: new URL("http://localhost/graphql-gateway/api/graphql"),
			method: "POST",
			req: new Request("http://localhost/graphql-gateway/api/graphql", { method: "POST" }),
			body: async () => ({ query, variables: { userId: fallbackUser.id }, operationName: "NotificationSubscription" }),
		});
		expect(res?.status).toBe(200);
		expect(res?.headers.get("content-type")).toContain("text/event-stream");

		const reader = res!.body!.getReader();
		const readPromise = reader.read();
		await new Promise((r) => setTimeout(r, 10));
		const pushed = pushNotification({ type: "compass:share", typename: "ResourceSharedNotification" });
		const { value } = await readPromise;
		const frame = typeof value === "string" ? value : new TextDecoder().decode(value);
		expect(frame.startsWith("data:")).toBe(true);
		const payload = JSON.parse(frame.slice("data:".length).trim());
		expect(payload.data.userNotifications.id).toBe(pushed.id);
		expect(payload.extensions.requestIndex).toBe(0);
		await reader.cancel();
	});
});
