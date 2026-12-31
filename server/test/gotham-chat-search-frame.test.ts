import { expect, test } from "bun:test";
import { withChatStatePage } from "../../scripts/browser-tests/gotham-chat-state-fixture";

const rooms = [
	{ id: "general", name: "General", kind: "channel" },
	{ id: "ops", name: "Zebra Ops", kind: "channel" },
];
const messages = [
	{ id: "m1", channel: "general", author: "states", text: "plain hello", createdAt: "2025-01-01T10:00:00Z" },
	{ id: "m2", channel: "ops", author: "states", text: "the zebra convoy is delayed", createdAt: "2025-01-02T10:00:00Z" },
];

const routeSearchFixture = async (page: Parameters<Parameters<typeof withChatStatePage>[1]>[0], queries: string[] = []) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: rooms } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
	await page.route("**/gotham/api/chat/search**", (route) => {
		const q = new URL(route.request().url()).searchParams.get("q") ?? "";
		queries.push(q);
		if (q === "boom") return route.fulfill({ status: 500, json: {} });
		const hit = messages.filter((m) => m.text.includes(q));
		const named = rooms.filter((r) => r.name.toLowerCase().includes(q));
		return route.fulfill({ json: { query: q, channels: named, messages: hit.map((m) => ({ ...m, channelName: rooms.find((r) => r.id === m.channel)?.name })) } });
	});
	await page.goto("http://chat.test/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
};

const enterMultiView = async (page: Parameters<Parameters<typeof withChatStatePage>[1]>[0]) => {
	await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
	await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
	await page.locator(".bp6-popover-content").waitFor({ state: "hidden" });
};

test("Multi-view sidebar stacks Search Chat, Search joined channels and the Multi-view row", async () => {
	await withChatStatePage({ width: 1604, height: 822 }, async (page) => {
		const queries: string[] = [];
		await routeSearchFixture(page, queries);
		expect(await page.getByLabel("Search Chat").count()).toBe(0);
		expect(await page.locator(".gx-ch-side-list").evaluate((element) => getComputedStyle(element).paddingTop)).toBe("0px");
		await enterMultiView(page);
		expect(await page.locator(".gx-ch-side-list").evaluate((element) => getComputedStyle(element).paddingTop)).toBe("13px");
		const box = async (selector: string) => (await page.locator(selector).first().boundingBox()) as { x: number; y: number; width: number; height: number };
		const chat = await box('.gx-ch-side input[aria-label="Search Chat"]');
		const nav = await box(".gx-ch-multi-nav");
		const joined = await box('.gx-ch-side input[aria-label="Search channels"]');
		const sectionHead = await box(".gx-ch-side .gx-ch-section-head");
		expect(chat.y).toBeLessThan(joined.y);
		expect(joined.y).toBeLessThan(nav.y);
		expect(sectionHead.y).toBe(nav.y + nav.height + 19);
		expect(await page.getByPlaceholder("Search joined channels...").count()).toBe(1);
		expect(await page.locator(".gx-ch-multi-nav").getAttribute("aria-current")).toBe("location");
		const navigation = await page.locator(".gx-ch-multi-nav").evaluate((element) => {
			const icon = element.querySelector("svg")?.getBoundingClientRect();
			if (!icon) throw new Error("Missing Multi-view icon");
			return { iconLeft: Math.round(icon.left * 0.75), gap: getComputedStyle(element).gap };
		});
		expect(navigation).toEqual({ iconLeft: 28, gap: "11px" });

		const input = page.getByLabel("Search Chat");
		expect(await input.evaluate((element) => getComputedStyle(element).textAlign)).toBe("center");
		await input.fill("zebra");
		expect(await input.evaluate((element) => getComputedStyle(element).textAlign)).toBe("start");
		const results = page.getByRole("region", { name: "Chat search results" });
		await results.getByText("the zebra convoy is delayed").waitFor();
		expect(queries).toEqual(["zebra"]);
		expect(await results.getByRole("button", { name: /Zebra Ops/ }).count()).toBeGreaterThan(0);
		expect(await results.getByText("plain hello").count()).toBe(0);

		await input.press("Escape");
		expect(await input.inputValue()).toBe("");
		expect(await results.count()).toBe(0);
		expect(await page.locator(".gx-ch-side .gx-ch-row").count()).toBeGreaterThanOrEqual(2);

		await input.fill("zebra");
		await results.getByText("the zebra convoy is delayed").waitFor();
		await input.evaluate((element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })));
		expect(await results.count()).toBe(1);
		await input.fill("nothing-like-this");
		await results.getByText('No results for "nothing-like-this"').waitFor();
		await input.fill("boom");
		await results.getByRole("alert").waitFor();
	});
});

test("Search Chat opens real hits via keyboard and pointer", async () => {
	await withChatStatePage({ width: 1604, height: 822 }, async (page) => {
		await routeSearchFixture(page);
		await enterMultiView(page);
		const input = page.getByLabel("Search Chat");
		const results = page.getByRole("region", { name: "Chat search results" });
		await input.fill("zebra");
		await results.getByText("the zebra convoy is delayed").waitFor();
		await input.press("ArrowDown");
		await page.keyboard.press("Shift+Tab");
		await input.press("Enter");
		await page.locator("#gx-msg-m2").waitFor();
		expect(await results.count()).toBe(0);
		await enterMultiView(page);
		await input.fill("zebra");
		await results.getByText("the zebra convoy is delayed").waitFor();
		await input.press("ArrowDown");
		expect(await page.evaluate(() => document.activeElement?.classList.contains("gx-ch-hit"))).toBe(true);
		await results.getByText("the zebra convoy is delayed").click();
		await page.locator(".gx-ch-head").waitFor();
		expect(await page.getByRole("region", { name: "Multi-view", exact: true }).count()).toBe(0);
		await page.locator("#gx-msg-m2").waitFor();
		expect(await page.locator(".gx-ch-row[aria-current='page']").innerText()).toContain("Zebra Ops");
		expect(new URL(page.url()).searchParams.get("channel")).toBe("ops");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Message");
	});
});

test("the Multi-view location row keeps a Highlight edge in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 720 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		await page.goto("http://chat.test/workspace/gothamChatApp");
		await page.locator(".gx-ch-row").first().waitFor();
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		const style = await page.locator(".gx-ch-multi-nav").evaluate((element) => {
			const probe = document.createElement("span");
			probe.style.color = "Highlight";
			document.body.append(probe);
			const highlight = getComputedStyle(probe).color;
			probe.remove();
			const css = getComputedStyle(element);
			return { edge: css.borderLeftColor, width: css.borderLeftWidth, highlight };
		});
		expect(style.width).toBe("3px");
		expect(style.edge).toBe(style.highlight);
	});
});
