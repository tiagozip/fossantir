import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { LEGACY_USER_ID } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost${path.startsWith("/notifications/api/") ? path : `/notifications/api${path}`}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(input) }), url, url.pathname);
	expect(response?.status).toBe(200);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response.json();
};

test("latest notifications filter, page, and reflect acknowledgement", async () => {
	const type = `test:latest:${crypto.randomUUID()}`;
	const first = await call("/notifications/api/notifications", "POST", { type, arguments: { message: "first" } });
	const second = await call("/notifications", "POST", { type, arguments: { message: "second" }, isPinned: true });
	const page = await call(`/notifications/latest?notificationTypes=${encodeURIComponent(type)}&pageLimit=1`);
	expect(page.values.map((item: { id: string }) => item.id)).toEqual([second.id]);
	expect(page.nextPageToken).toBe("1");
	expect((await call(`/notifications/latest?notificationTypes=${encodeURIComponent(type)}&pageStart=1`)).values[0].id).toBe(first.id);
	expect((await call("/notifications/pinned/latest?limit=1")).values[0].id).toBe(second.id);
	const updated = await call(`/notifications/${second.id}/state`, "PUT", { isRevoked: true });
	expect(updated.notification.isRevoked).toBe(true);
	expect((await call(`/notifications/pinned/latest?notificationTypes=${encodeURIComponent(type)}`)).values).toEqual([]);
	expect((await call(`/notifications/latest?notificationTypes=${encodeURIComponent(type)}`)).values.map((item: { id: string }) => item.id)).toEqual([first.id]);
	expect((await call(`/notifications/latest?notificationTypes=${encodeURIComponent(type)}&includeRevoked=true`)).values).toHaveLength(2);
	await call("/notifications/api/acknowledged", "PUT", { additions: [first.id] });
	expect((await call("/notifications/api/acknowledged")).additions).toContain(first.id);
	await call("/notifications/api/acknowledged", "PUT", { removals: [first.id] });
	expect((await call("/notifications/api/acknowledged")).additions).not.toContain(first.id);
	const acknowledged = await call("/notifications/acknowledge?limit=1", "POST");
	expect(acknowledged.values.map((item: { id: string }) => item.id)).toEqual([first.id]);
	expect(acknowledged.values[0].acknowledged).toBe(true);
	expect((await call("/notifications/api/acknowledged")).additions).toContain(first.id);
 const stored = await kvGet<Record<string, Array<{ id: string; acknowledged: boolean; notification: { isRevoked: boolean } }>>>("notifications", "items");
 expect(stored?.[LEGACY_USER_ID].find((item) => item.id === first.id)?.acknowledged).toBe(true);
 expect(stored?.[LEGACY_USER_ID].find((item) => item.id === second.id)?.notification.isRevoked).toBe(true);
});
