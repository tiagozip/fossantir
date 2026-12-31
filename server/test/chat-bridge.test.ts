import { expect, test } from "bun:test";
import chatBridge from "../services/chat-bridge";

const call = async (path: string, method: string, body: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	return chatBridge.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	});
};

test("chat bridge admin list endpoints return stable empty pages", async () => {
	const accounts = await (
		await call("/chat-bridge/api/admin/bridge-accounts-v2", "PUT", {
			pageSize: 100,
		})
	)?.json();
	expect(accounts.values).toEqual([]);
	expect(accounts.nextPageToken).toBeNull();

	const gateways = await (
		await call("/chat-bridge/api/admin/list-gateways", "PUT", {})
	)?.json();
	expect(gateways.values).toEqual([]);
	expect(gateways.nextPageToken).toBeNull();
});

test("chat bridge admin mutating endpoints keep local in-memory state", async () => {
	await call("/chat-bridge/api/admin/create-or-update-bridge-accounts", "PUT", {
		bridgeAccounts: [{ id: "account-a", displayName: "Account A" }],
	});
	const accounts = await (
		await call("/chat-bridge/api/admin/bridge-accounts-v2", "PUT", {})
	)?.json();
	expect(accounts.values).toEqual([{ id: "account-a", displayName: "Account A" }]);

	await call("/chat-bridge/api/admin/create-gateways", "PUT", {
		gateways: [{ id: "gateway-a" }],
	});
	const gateways = await (
		await call("/chat-bridge/api/admin/gateways-v2", "PUT", {})
	)?.json();
	expect(gateways.values).toEqual([{ id: "gateway-a" }]);
});
