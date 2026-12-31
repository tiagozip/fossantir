import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const origin = "http://localhost:8930";

test("mention search shows loading, empty and error states without stale results", async () => {
	await withChatStatePage({ width: 1280, height: 900 }, async (page) => {
		await page.route("**/api/v2/ontologies/fossantir/objectTypes?*", (route: { fulfill: (response: { json: unknown }) => Promise<void> }) => route.fulfill({ json: { data: [] } }));
		const old = Promise.withResolvers<void>();
		const completed = Promise.withResolvers<void>();
		await page.route("**/gotham/api/users?*", async (route: { request: () => { url: () => string }; fulfill: (response: { json: unknown; status?: number }) => Promise<void> }) => {
			const query = new URL(route.request().url()).searchParams.get("q");
			if (query === "old") {
				await old.promise;
				await route.fulfill({ json: { data: [{ id: "stale", username: "stale", displayName: "Stale result" }] } });
				completed.resolve();
				return;
			}
			if (query === "error") return route.fulfill({ status: 503, json: {} });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const input = page.getByRole("textbox", { name: "Message", exact: true });
		await input.waitFor();
		const sends: string[] = [];
		page.on("request", (request: { url: () => string; method: () => string }) => {
			if (request.url().endsWith("/v1/messages") && request.method() === "POST") sends.push(request.url());
		});
		const requested = page.waitForRequest((request: { url: () => string }) => request.url().includes("q=old&"));
		await input.fill("@old");
		await requested;
		await page.getByText("Searching people and objects", { exact: true }).waitFor();
		expect(await input.evaluate((element: Element) => element === document.activeElement)).toBe(true);
		await input.press("Enter");
		expect(await input.inputValue()).toBe("@old");
		expect(sends).toHaveLength(0);
		if (process.env.CHAT_LOADING_SCREENSHOT) await page.screenshot({ path: process.env.CHAT_LOADING_SCREENSHOT });
		await input.fill("@none");
		await page.getByText("No matching people or objects", { exact: true }).waitFor();
		expect(await page.getByRole("menuitem", { name: "Stale result" }).count()).toBe(0);
		old.resolve();
		await completed.promise;
		await page.waitForTimeout(200);
		expect(await page.getByText("Stale result", { exact: true }).count()).toBe(0);
		expect(await page.getByText("No matching people or objects", { exact: true }).count()).toBe(1);
		await input.fill("@error");
		await page.getByText("Some suggestions could not be loaded", { exact: true }).waitFor();
		expect(await input.inputValue()).toBe("@error");
		await input.press("Escape");
		await page.locator(".gx-search-menu").waitFor({ state: "hidden" });
		expect(await input.inputValue()).toBe("@error");
		await input.fill("");
	});
}, 60_000);
