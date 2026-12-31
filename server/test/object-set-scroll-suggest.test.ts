import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import objects from "../services/object-set-service";

registerExtraSeed();

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await objects.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path,
		method: "POST",
		body: async () => body,
	});
	return (response as Response).json();
};

const orders = { type: "base", base: { objectTypeId: "orders" } };

test("scroll endpoint returns paginated objects", async () => {
	const page = await call("/object-set-service/api/scroll/v2", {
		objectSet: orders,
		pageSize: 10,
	});
	expect(page.objects.length).toBe(10);
	expect(page.totalCount).toBeGreaterThan(20);
	expect(page.nextPageToken).not.toBeNull();
	
	const next = await call("/object-set-service/api/scroll/v2/next", {
		objectSet: orders,
		pageSize: 10,
		scrollToken: page.nextPageToken,
	});
	expect(next.objects.length).toBe(10);
});

test("suggest endpoint returns matching terms", async () => {
	const suggestions = await call("/object-set-service/api/suggest", {
		objectSet: orders,
		query: "shipped",
		pageSize: 10,
	});
	expect(suggestions.suggestions.length).toBeGreaterThan(0);
	expect(suggestions.suggestions.some((s: any) => s.text === "shipped")).toBe(true);
});
