import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const origin = "http://localhost:8932";
const feedName = (i: number) => (i === 0 ? "regionalinspectionregister".repeat(10) : `Feed ${i}`);

const inboxFrame = async (visit: (page: Page) => Promise<void>, crowded = false, empty = false, failing = false) => {
	const previous = process.env.FOSSANTIR_PRODUCT;
	process.env.FOSSANTIR_PRODUCT = "gotham";
	const { default: gotham, gothamWorkspacePage } = await import("../services/gotham").finally(() => {
		if (previous === undefined) delete process.env.FOSSANTIR_PRODUCT;
		else process.env.FOSSANTIR_PRODUCT = previous;
	});
	const { product, setProduct } = await import("../lib/product-flavor");
	const priorProduct = product();
	if (priorProduct !== "gotham") await setProduct("gotham");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 }, deviceScaleFactor: 1 });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			const path = url.pathname;
			if (path === "/workspace/inboxApp") {
				const shell = gothamWorkspacePage(path);
				if (!shell) throw new Error("Inbox shell unavailable");
				return route.fulfill({ contentType: "text/html", body: await shell.text() });
			}
			if (path.startsWith("/gotham/assets/")) {
				const response = await gotham.handle({ req: new Request(url), method: "GET", path, url, body: async () => undefined });
				if (!response) return route.abort();
				return route.fulfill({ contentType: response.headers.get("content-type") ?? undefined, body: await response.text() });
			}
			if (path.endsWith(".woff2") && path.startsWith("/assets/content-addressable-storage/frontend/")) {
				const font = Bun.file(`${import.meta.dir}/../../bundles/frontend/${path.split("/").at(-1)}`);
				if (await font.exists()) return route.fulfill({ contentType: "font/woff2", body: Buffer.from(await font.arrayBuffer()) });
			}
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader", displayName: "Reader" } });
			if (path === "/gotham/api/settings") return route.fulfill({ json: {} });
			if (crowded && path === "/gotham/api/v1/channels") {
				return route.fulfill({ json: { data: Array.from({ length: 35 }, (_, i) => ({ id: `channel-${i}`, name: feedName(i) })) } });
			}
			if (crowded && path === "/gotham/api/v1/messages") {
				return route.fulfill({ json: { data: Array.from({ length: 35 }, (_, i) => ({ id: `message-${i}`, channel: `channel-${i}`, author: "other", text: `@reader ${"A detailed notification\n".repeat(60)}`, createdAt: `2024-01-${String((i % 28) + 1).padStart(2, "0")}T12:00:00Z` })) } });
			}
			if (failing && path.startsWith("/gotham/api/v1/")) return route.fulfill({ status: 500, json: { error: "unavailable" } });
			if (empty && path.startsWith("/gotham/api/")) return route.fulfill({ json: { data: [] } });
			if (path === "/gotham/api/v1/boards") {
				return route.fulfill({ json: { data: [{ id: "board", name: "Facilities", cards: [{ id: "card", title: "Review inspection notes", assignee: "reader", stage: "todo", created: "2023-06-15T19:59:00Z" }] }] } });
			}
			if (path === "/gotham/api/v1/notifications" && route.request().method() === "POST") {
				return route.fulfill({ json: { id: "state", ...route.request().postDataJSON() } });
			}
			if (path.startsWith("/gotham/api/")) return route.fulfill({ json: { data: [] } });
			return route.abort();
		});
		await page.goto(`${origin}/workspace/inboxApp`);
		if (failing) {
			await page.getByText("Inbox failed to load").waitFor();
		} else if (empty) {
			await page.locator(".gx-ib").waitFor();
		} else if (crowded) {
			await page.locator(".gx-ib-open").first().click();
			await page.locator(".gx-ib-detail-bar").waitFor();
		} else {
			await page.getByRole("button", { name: /Review inspection notes/ }).click();
			await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		}
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		await visit(page);
	} finally {
		await browser.close();
		if (priorProduct !== "gotham") await setProduct(priorProduct);
	}
};

test("aligns Inbox panel dividers and toolbars within the reference crop", async () => {
	await inboxFrame(async (page) => {
		const box = async (selector: string) => {
			const rect = await page.locator(selector).boundingBox();
			if (!rect) throw new Error(`${selector} is not visible`);
			return Object.fromEntries(Object.entries(rect).map(([key, value]) => [key, Math.round(value)]));
		};
		await expect(page.getByRole("complementary", { name: "Inbox feeds" }).count()).resolves.toBe(1);
		await expect(page.getByRole("region", { name: "Messages", exact: true }).count()).resolves.toBe(1);
		await expect(page.getByRole("region", { name: "Selected message", exact: true }).count()).resolves.toBe(1);
		const frame = await box(".gx-ib");
		expect(frame).toMatchObject({ width: 1163, height: 615 });
		expect(await box(".gx-ib-side")).toMatchObject({ x: 0, width: 191 });
		expect(await box(".gx-ib-list")).toMatchObject({ x: 191, width: 312 });
		expect(await box(".gx-ib-detail")).toMatchObject({ x: 503, width: 660 });
		for (const selector of [".gx-ib-side-head", ".gx-ib-list-head", ".gx-ib-detail-bar"]) {
			expect(await box(selector)).toMatchObject({ y: frame.y, height: 38 });
		}
		expect(await box(".gx-ib-toolbar")).toMatchObject({ y: frame.y + 38, height: 30 });
		const listHeadingInset = await page.locator(".gx-ib-list-head").evaluate((el) => {
			const style = getComputedStyle(el);
			return { left: style.paddingLeft, right: style.paddingRight };
		});
		expect(listHeadingInset).toEqual({ left: "15px", right: "8px" });
		const inset = await page.locator(".gx-ib-side-head").evaluate((el) => {
			const style = getComputedStyle(el);
			return { left: style.paddingLeft, right: style.paddingRight, gap: style.gap };
		});
		expect(inset).toEqual({ left: "8px", right: "8px", gap: "6px" });
		const borders = await page.locator(".gx-ib").evaluate((inbox) => {
			const color = (selector: string, edge: "borderRightColor" | "borderBottomColor") => {
				const panel = inbox.querySelector(selector);
				if (!panel) throw new Error(`${selector} is missing`);
				return getComputedStyle(panel)[edge];
			};
			return [
				color(".gx-ib-side", "borderRightColor"),
				color(".gx-ib-side-head", "borderBottomColor"),
				color(".gx-ib-list", "borderRightColor"),
				color(".gx-ib-list-head", "borderBottomColor"),
				color(".gx-ib-detail-bar", "borderBottomColor"),
				color(".gx-ib-toolbar", "borderBottomColor"),
			];
		});
		expect(borders).toEqual(["rgb(55, 60, 66)", "rgb(59, 66, 74)", "rgb(69, 74, 80)", "rgb(49, 54, 60)", "rgb(49, 54, 60)", "rgb(38, 39, 43)"]);
		const backgrounds = await page.locator(".gx-ib").evaluate((inbox) => {
			const detail = inbox.querySelector(".gx-ib-detail");
			if (!detail) throw new Error("Selected message pane is missing");
			return [getComputedStyle(inbox).backgroundColor, getComputedStyle(detail).backgroundColor];
		});
		expect(backgrounds).toEqual(["rgb(37, 42, 49)", "rgb(37, 42, 49)"]);
	});
});

test("keeps crowded pane headers visible and content independently scrollable", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 1163, height: 320 });
		const metrics = await page.evaluate(() => {
			const measure = (selector: string) => {
				const el = document.querySelector<HTMLElement>(selector);
				if (!el) throw new Error(`${selector} is missing`);
				const rect = el.getBoundingClientRect();
				return { y: rect.y, height: rect.height, bottom: rect.bottom, client: el.clientHeight, scroll: el.scrollHeight, overflow: getComputedStyle(el).overflowY };
			};
			return Object.fromEntries([".gx-ib", ".gx-ib-side-head", ".gx-ib-side-list", ".gx-ib-list-head", ".gx-ib-toolbar", ".gx-ib-items", ".gx-ib-detail-bar", ".gx-ib-body"].map((selector) => [selector, measure(selector)]));
		});
		const bottom = metrics[".gx-ib"].bottom;
		for (const selector of [".gx-ib-side-head", ".gx-ib-list-head", ".gx-ib-detail-bar"]) expect(metrics[selector].height).toBe(38);
		expect(metrics[".gx-ib-toolbar"].height).toBe(30);
		for (const selector of [".gx-ib-side-list", ".gx-ib-items", ".gx-ib-body"]) {
			expect(metrics[selector].bottom).toBeLessThanOrEqual(bottom);
			expect(metrics[selector].scroll).toBeGreaterThan(metrics[selector].client);
			expect(metrics[selector].overflow).toBe("auto");
		}
		const scroll = await page.evaluate(() => {
			const selectors = [".gx-ib-side-list", ".gx-ib-items", ".gx-ib-body"];
			return selectors.map((selector) => {
				const el = document.querySelector<HTMLElement>(selector);
				if (!el) throw new Error(`${selector} is missing`);
				el.scrollTop = el.scrollHeight;
				return el.scrollTop;
			});
		});
		for (const position of scroll) expect(position).toBeGreaterThan(0);
		for (const selector of [".gx-ib-side-head", ".gx-ib-list-head", ".gx-ib-detail-bar"]) expect((await page.locator(selector).boundingBox())?.y).toBe(32);
	}, true);
});

test("contains crowded panes with classic-width scrollbars", async () => {
	await inboxFrame(async (page) => {
		await page.addStyleTag({ content: ".gx-ib ::-webkit-scrollbar { width: 15px; height: 15px; }" });
		for (const width of [1163, 680]) {
			await page.setViewportSize({ width, height: 320 });
			const metrics = await page.evaluate(() => {
				const panes = [".gx-ib-side-list", ".gx-ib-items", ".gx-ib-body"].map((selector) => {
					const element = document.querySelector<HTMLElement>(selector);
					if (!element) throw new Error(`${selector} is missing`);
					return { width: element.clientWidth, scroll: element.scrollWidth, height: element.clientHeight, scrollHeight: element.scrollHeight };
				});
				return { panes, documentWidth: document.documentElement.scrollWidth, viewport: innerWidth };
			});
			expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewport);
			for (const pane of metrics.panes) {
				expect(pane.scroll).toBeLessThanOrEqual(pane.width);
				expect(pane.scrollHeight).toBeGreaterThan(pane.height);
			}
			for (const selector of [".gx-ib-side-head", ".gx-ib-list-head", ".gx-ib-detail-bar"]) expect((await page.locator(selector).boundingBox())?.height).toBe(38);
		}
	}, true);
});

test("bounds crowded stacked panes and keeps their contents independently scrollable", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 420, height: 540 });
		const measures = await page.evaluate(() => {
			const measure = (selector: string) => {
				const el = document.querySelector<HTMLElement>(selector);
				if (!el) throw new Error(`${selector} is missing`);
				return { height: el.getBoundingClientRect().height, client: el.clientHeight, scroll: el.scrollHeight };
			};
			return Object.fromEntries([".gx-ib-side", ".gx-ib-list", ".gx-ib-detail", ".gx-ib-side-list", ".gx-ib-items", ".gx-ib-body"].map((selector) => [selector, measure(selector)]));
		});
		for (const selector of [".gx-ib-side", ".gx-ib-list", ".gx-ib-detail"]) expect(measures[selector].height).toBe(240);
		for (const selector of [".gx-ib-side-list", ".gx-ib-items", ".gx-ib-body"]) expect(measures[selector].scroll).toBeGreaterThan(measures[selector].client);
	}, true);
});

test("keeps short Inbox frames inside the viewport", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 1163, height: 140 });
		const frame = await page.locator(".gx-ib").boundingBox();
		const headers = await Promise.all([".gx-ib-side-head", ".gx-ib-list-head", ".gx-ib-detail-bar"].map((selector) => page.locator(selector).boundingBox()));
		if (!frame || headers.some((header) => !header)) throw new Error("Inbox frame is missing");
		expect(frame.y).toBe(32);
		expect(frame.y + frame.height).toBeLessThanOrEqual(140);
		for (const header of headers) {
			expect(header?.height).toBe(38);
			expect(header?.y).toBe(32);
		}
		expect((await page.locator(".gx-ib-items").boundingBox())?.height).toBeGreaterThan(0);
		expect((await page.locator(".gx-ib-body").boundingBox())?.height).toBeGreaterThan(0);
	});
});

test("keeps populated message rows reachable below the toolbar at tiny desktop heights", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 1163, height: 96 });
		expect((await page.locator(".gx-ib-items").boundingBox())?.height).toBeGreaterThan(0);
		await page.mouse.move(350, 70);
		await page.mouse.wheel(0, 100);
		await page.waitForFunction(() => (document.querySelector(".gx-ib")?.scrollTop ?? 0) > 0);
		const row = page.getByRole("button", { name: /Review inspection notes/ });
		await row.focus();
		expect(await row.evaluate((element) => element === document.activeElement)).toBe(true);
		const bounds = await row.boundingBox();
		if (!bounds) throw new Error("Message row is missing");
		expect(bounds.y).toBeGreaterThanOrEqual(32);
		expect(bounds.y).toBeLessThan(96);
		await page.getByRole("button", { name: "Filters (0)", exact: true }).evaluate((element) => element.scrollIntoView({ block: "end" }));
		const filters = await page.getByRole("button", { name: "Filters (0)", exact: true }).boundingBox();
		if (!filters) throw new Error("Filters is missing");
		expect(filters.y).toBeGreaterThanOrEqual(32);
		expect(filters.y + filters.height).toBeLessThanOrEqual(96);
	});
});

test("keeps every pane reachable at a narrow viewport", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 420, height: 540 });
		const widths = await page.locator(".gx-ib").evaluate((inbox) => {
			const pane = (selector: string) => {
				const el = inbox.querySelector<HTMLElement>(selector);
				if (!el) throw new Error(`${selector} is missing`);
				const rect = el.getBoundingClientRect();
				return { width: rect.width, left: rect.left, right: rect.right };
			};
			return {
				frame: inbox.getBoundingClientRect().width,
				side: pane(".gx-ib-side"),
				list: pane(".gx-ib-list"),
				detail: pane(".gx-ib-detail"),
			};
		});
		expect(widths.side.width).toBeGreaterThan(0);
		expect(widths.list.width).toBeGreaterThan(0);
		expect(widths.detail.width).toBeGreaterThan(0);
		expect(widths.detail.right).toBeLessThanOrEqual(widths.frame);
		const frame = page.locator(".gx-ib");
		await page.getByRole("textbox", { name: "Search for feeds" }).focus();
		await expect(frame.evaluate((el) => el.scrollTop)).resolves.toBe(0);
		const archive = page.getByRole("button", { name: "Archive", exact: true });
		for (let i = 0; i < 25; i++) {
			await page.keyboard.press("Tab");
			if (await archive.evaluate((el) => el === document.activeElement)) break;
		}
		await expect(archive.evaluate((el) => el === document.activeElement)).resolves.toBe(true);
		await expect(frame.evaluate((el) => el.scrollTop)).resolves.toBeGreaterThan(0);
		const action = await archive.boundingBox();
		if (!action) throw new Error("Archive action is missing");
		expect(action.y + action.height).toBeLessThanOrEqual(540);
		await page.getByRole("button", { name: "Open in Workbench" }).click();
		expect(new URL(page.url()).pathname).toBe("/workspace/targetWorkbench");
	});
});

test("keeps stacked detail actions reachable at 320px", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 200 });
		const archive = page.getByRole("button", { name: "Archive", exact: true });
		await archive.scrollIntoViewIfNeeded();
		const bar = await page.locator(".gx-ib-detail-bar").boundingBox();
		const open = await page.getByRole("button", { name: "Open in Workbench" }).boundingBox();
		if (!bar || !open) throw new Error("Detail actions are missing");
		expect(open.x).toBeGreaterThanOrEqual(bar.x);
		expect(open.x + open.width).toBeLessThanOrEqual(bar.x + bar.width);
		await page.getByRole("button", { name: "Open in Workbench" }).click();
		expect(new URL(page.url()).pathname).toBe("/workspace/targetWorkbench");
	});
});

test("keeps detail actions inside the pane near the responsive breakpoint", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 680, height: 540 });
		const bar = await page.locator(".gx-ib-detail-bar").boundingBox();
		const open = await page.getByRole("button", { name: "Open in Workbench" }).boundingBox();
		if (!bar || !open) throw new Error("Detail actions are not visible");
		expect(open.x).toBeGreaterThanOrEqual(bar.x);
		expect(open.x + open.width).toBeLessThanOrEqual(bar.x + bar.width);
	});
});

test("keeps list actions reachable when a feed title is long", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 760, height: 540 });
		await page.locator(".gx-ib-feed").filter({ hasText: feedName(0) }).click();
		const header = page.locator(".gx-ib-list-head");
		await expect(header.textContent()).resolves.toContain(feedName(0));
		const actions = header.getByRole("button", { name: "List actions" });
		const panel = await page.locator(".gx-ib-list").boundingBox();
		const control = await actions.boundingBox();
		if (!panel || !control) throw new Error("List actions are not visible");
		expect(control.x + control.width).toBeLessThanOrEqual(panel.x + panel.width);
		await actions.click();
		await page.getByRole("menuitem", { name: "Refresh" }).waitFor();
	}, true);
});

test("opens each header popover inside the viewport next to its trigger", async () => {
	await inboxFrame(async (page) => {
		for (const name of ["Inbox settings", "List actions", "Filters (0)"]) {
			const trigger = page.getByRole("button", { name });
			await trigger.click();
			const popover = page.locator(".bp6-popover, .bp5-popover").first();
			await popover.waitFor();
			const box = await popover.boundingBox();
			const anchor = await trigger.boundingBox();
			if (!box || !anchor) throw new Error(`${name} popover is not visible`);
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.y).toBeGreaterThanOrEqual(anchor.y);
			expect(box.x + box.width).toBeLessThanOrEqual(1163);
			expect(box.y + box.height).toBeLessThanOrEqual(647);
			await page.keyboard.press("Escape");
			await popover.waitFor({ state: "detached" });
		}
	});
});

test("keeps header popovers within a compact stacked Inbox viewport", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 320 });
		for (const name of ["Inbox settings", "List actions", "Filters (0)"]) {
			await page.getByRole("button", { name, exact: true }).click();
			const popover = page.locator(".bp6-popover");
			await popover.waitFor();
			await expect(popover.evaluate(async (el) => {
				await Promise.all(el.getAnimations().map((animation) => animation.finished));
				const { left, top, right, bottom } = el.getBoundingClientRect();
				return { horizontal: left >= 0 && right <= innerWidth, vertical: top >= 0 && bottom <= innerHeight };
			})).resolves.toEqual({ horizontal: true, vertical: true });
			await page.keyboard.press("Escape");
			await popover.waitFor({ state: "detached" });
		}
	});
});

test("contains the list actions menu at short desktop heights", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 1163, height: 140 });
		await page.getByRole("button", { name: "List actions" }).click();
		const popover = page.locator(".bp6-popover");
		await expect(popover.evaluate(async (element) => {
			await Promise.all(element.getAnimations().map((animation) => animation.finished));
			const { top, bottom } = element.getBoundingClientRect();
			return { top, bottom, contained: top >= 0 && bottom <= innerHeight };
		})).resolves.toMatchObject({ contained: true });
		await page.getByRole("menuitem", { name: "Refresh", exact: true }).click();
		await popover.waitFor({ state: "detached" });
	});
});

test("contains Filters at short desktop heights and clears an active query", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 1163, height: 140 });
		await page.getByRole("button", { name: "Filters (0)" }).click();
		const input = page.getByRole("textbox", { name: "Filter messages", exact: true });
		await input.fill("Review");
		const panel = page.locator(".gx-ib-filterbox");
		await panel.evaluate(async (element) => {
			const popover = element.closest(".bp6-popover");
			await Promise.all((popover?.getAnimations({ subtree: true }) ?? []).map((animation) => animation.finished));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		});
		const bounds = await panel.boundingBox();
		if (!bounds) throw new Error("Filters panel is missing");
		expect(bounds.y).toBeGreaterThanOrEqual(0);
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(140);
		await page.getByRole("button", { name: "Clear filters", exact: true }).click();
		expect(await input.inputValue()).toBe("");
		await expect(page.getByRole("button", { name: "Filters (0)" }).count()).resolves.toBe(1);
	});
});

test("contains the Group by menu at short desktop heights", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 1163, height: 140 });
		await page.getByRole("button", { name: "Group by" }).click();
		const menu = page.getByRole("menuitem", { name: "By feed" });
		await menu.waitFor();
		await menu.evaluate(async (element) => {
			const popover = element.closest(".bp6-popover");
			await Promise.all((popover?.getAnimations({ subtree: true }) ?? []).map((animation) => animation.finished));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		});
		const bounds = await page.locator(".bp6-popover .bp6-menu").boundingBox();
		if (!bounds) throw new Error("Group by menu is missing");
		expect(bounds.y).toBeGreaterThanOrEqual(0);
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(140);
		expect(bounds.x).toBeGreaterThanOrEqual(0);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(1163);
		await menu.click();
		await expect(page.locator(".gx-ib-group-head").count()).resolves.toBeGreaterThan(0);
	});
});

test("keeps the three-pane frame when there are no messages", async () => {
	await inboxFrame(
		async (page) => {
			const box = async (selector: string) => {
				const rect = await page.locator(selector).boundingBox();
				if (!rect) throw new Error(`${selector} is not visible`);
				return Object.fromEntries(Object.entries(rect).map(([key, value]) => [key, Math.round(value)]));
			};
			expect(await box(".gx-ib")).toMatchObject({ width: 1163, height: 615 });
			expect(await box(".gx-ib-side")).toMatchObject({ x: 0, width: 191 });
			expect(await box(".gx-ib-list")).toMatchObject({ x: 191, width: 312 });
			expect(await box(".gx-ib-detail")).toMatchObject({ x: 503, width: 660 });
			await expect(page.getByText("No message selected").count()).resolves.toBe(1);
			await page.setViewportSize({ width: 1163, height: 140 });
			const detail = page.locator(".gx-ib-detail");
			const title = page.getByText("No message selected");
			await title.scrollIntoViewIfNeeded();
			const paneBounds = await detail.boundingBox();
			const titleBounds = await title.boundingBox();
			if (!paneBounds || !titleBounds) throw new Error("Empty detail is missing");
			expect(titleBounds.y).toBeGreaterThanOrEqual(paneBounds.y);
			expect(titleBounds.y + titleBounds.height).toBeLessThanOrEqual(paneBounds.y + paneBounds.height);
		},
		false,
		true,
	);
});

test("fills a 1920 by 1080 viewport without horizontal overflow", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 1920, height: 1080 });
		const metrics = await page.evaluate(() => {
			const rect = (selector: string) => {
				const box = document.querySelector(selector)?.getBoundingClientRect();
				if (!box) throw new Error(`${selector} is missing`);
				return { x: Math.round(box.x), width: Math.round(box.width), bottom: Math.round(box.bottom) };
			};
			return {
				side: rect(".gx-ib-side"),
				list: rect(".gx-ib-list"),
				detail: rect(".gx-ib-detail"),
				scroll: document.documentElement.scrollWidth,
				inner: innerWidth,
				innerHeight,
			};
		});
		expect(metrics.scroll).toBeLessThanOrEqual(metrics.inner);
		expect(metrics.detail.x + metrics.detail.width).toBe(1920);
		expect(metrics.side.width + metrics.list.width + metrics.detail.width).toBe(1920);
		expect(metrics.detail.bottom).toBe(metrics.innerHeight);
	});
});

test("centers the new channel dialog over the inbox frame", async () => {
	await inboxFrame(async (page) => {
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).first().click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: "Move to channel" }).hover();
		await page.locator(".bp6-menu-item", { hasText: /^New channel\.\.\.$/ }).click();
		await page.waitForFunction(() => { const d = document.querySelector(".bp6-dialog"); return d ? Math.round(d.getBoundingClientRect().width) === 360 : false; });
		const dialog = await page.locator(".bp6-dialog").boundingBox();
		if (!dialog) throw new Error("New channel dialog is not visible");
		expect(Math.round(dialog.width)).toBe(360);
		expect(Math.abs(dialog.x + dialog.width / 2 - 1163 / 2)).toBeLessThanOrEqual(1);
		expect(dialog.y).toBeGreaterThan(0);
		expect(dialog.y + dialog.height).toBeLessThan(647);
		await page.keyboard.press("Escape");
		await page.locator(".bp6-dialog").waitFor({ state: "detached" });
	});
});

test("contains the new channel dialog inside a short compact viewport", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 200 });
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).first().click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: "Move to channel" }).hover();
		await page.locator(".bp6-menu-item", { hasText: /^New channel\.\.\.$/ }).click();
		const dialog = page.getByRole("dialog", { name: "New channel" });
		await dialog.waitFor();
		await page.waitForTimeout(400);
		const box = await dialog.boundingBox();
		if (!box) throw new Error("New channel dialog is missing");
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.y).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(320);
		expect(box.y + box.height).toBeLessThanOrEqual(200);
		await page.setViewportSize({ width: 320, height: 140 });
		const shortBox = await dialog.boundingBox();
		if (!shortBox) throw new Error("New channel dialog is missing after resize");
		expect(shortBox.y).toBeGreaterThanOrEqual(0);
		expect(shortBox.y + shortBox.height).toBeLessThanOrEqual(140);
		const input = dialog.getByRole("textbox", { name: "Channel name" });
		await input.focus();
		await input.fill("Regional updates");
		expect(await input.inputValue()).toBe("Regional updates");
		const inputBox = await input.boundingBox();
		if (!inputBox) throw new Error("Channel name is missing");
		expect(inputBox.y).toBeGreaterThanOrEqual(0);
		expect(inputBox.y + inputBox.height).toBeLessThanOrEqual(140);
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
	});
});

test("keeps message context menus inside the viewport near the bottom edge", async () => {
	await inboxFrame(
		async (page) => {
			const row = page.locator("li.gx-ib-item").last();
			const box = await row.boundingBox();
			if (!box) throw new Error("Message row is not visible");
			await row.click({ button: "right", position: { x: box.width - 4, y: box.height - 2 } });
			const menu = page.locator(".bp6-context-menu-popover, .bp6-popover").last();
			await menu.waitFor();
			await page.waitForTimeout(300);
			const rect = await menu.boundingBox();
			if (!rect) throw new Error("Context menu is not visible");
			expect(rect.x).toBeGreaterThanOrEqual(0);
			expect(rect.y).toBeGreaterThanOrEqual(0);
			expect(rect.x + rect.width).toBeLessThanOrEqual(1163);
			expect(rect.y + rect.height).toBeLessThanOrEqual(647);
		},
		true,
	);
});

test("keeps compact message context menus inside the viewport", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 540 });
		const row = page.locator("li.gx-ib-item").first();
		await row.click({ button: "right", position: { x: 160, y: 16 } });
		const menu = page.locator(".bp6-context-menu-popover");
		await menu.waitFor();
		await menu.evaluate(async (element) => {
			await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		});
		const rect = await menu.boundingBox();
		if (!rect) throw new Error("Message menu is not visible");
		expect(rect.x).toBeGreaterThanOrEqual(0);
		expect(rect.x + rect.width).toBeLessThanOrEqual(320);
		expect(rect.y).toBeGreaterThanOrEqual(0);
		expect(rect.y + rect.height).toBeLessThanOrEqual(540);
	});
});

test("keeps a long channel submenu inside a compact Inbox viewport", async () => {
	await inboxFrame(
		async (page) => {
			const channelName = "Regional inspection channel ".repeat(2).trim();
			await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { feedChannels: { "Feed 1": channelName } } }));
			await page.reload();
			await page.setViewportSize({ width: 320, height: 540 });
			await page.locator(".gx-ib-feed").filter({ has: page.getByText("Feed 2", { exact: true }) }).click({ button: "right" });
			await page.getByRole("menuitem", { name: "Move to channel" }).hover();
			const submenu = page.locator("div.bp6-submenu");
			await submenu.waitFor();
			await page.waitForTimeout(200);
			await expect(submenu.getByText(channelName, { exact: true }).count()).resolves.toBe(1);
			const rect = await submenu.boundingBox();
			if (!rect) throw new Error("Channel submenu is missing");
			expect(rect.x).toBeGreaterThanOrEqual(0);
			expect(rect.x + rect.width).toBeLessThanOrEqual(320);
			const moved = page.waitForRequest((request) => request.url().endsWith("/gotham/api/users/me/prefs") && request.method() === "PUT");
			await submenu.getByText(channelName, { exact: true }).click();
			expect((await moved).postDataJSON().feedChannels["Feed 2"]).toBe(channelName);
		},
		true,
	);
});

test("scrolls crowded channel submenus within a compact viewport", async () => {
	await inboxFrame(async (page) => {
		const feedChannels = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Feed ${i + 3}`, `Channel ${String(i).padStart(2, "0")}`]));
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { feedChannels } }));
		await page.reload();
		await page.setViewportSize({ width: 320, height: 540 });
		await page.locator(".gx-ib-feed").filter({ has: page.getByText("Feed 2", { exact: true }) }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to channel" }).hover();
		const submenu = page.locator(".gx-ib-channel-menu");
		await submenu.waitFor();
		await submenu.evaluate(async (element) => {
			await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		});
		const metrics = await submenu.evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			return { top: bounds.top, bottom: bounds.bottom, height: bounds.height, client: element.clientHeight, scroll: element.scrollHeight };
		});
		expect(metrics.height).toBeLessThanOrEqual(524);
		expect(metrics.top).toBeGreaterThanOrEqual(0);
		expect(metrics.bottom).toBeLessThanOrEqual(540);
		expect(metrics.scroll).toBeGreaterThan(metrics.client);
		await submenu.hover();
		await page.mouse.wheel(0, 2000);
		await page.waitForFunction(() => (document.querySelector(".gx-ib-channel-menu")?.scrollTop ?? 0) > 0);
		const create = submenu.getByText("New channel...", { exact: true });
		await page.waitForFunction(() => {
			const menu = document.querySelector(".gx-ib-channel-menu");
			return !!menu && menu.scrollTop + menu.clientHeight >= menu.scrollHeight - 1;
		});
		const createBounds = await create.boundingBox();
		if (!createBounds) throw new Error("New channel is missing after scrolling");
		expect(createBounds.y).toBeGreaterThanOrEqual(metrics.top);
		expect(createBounds.y + createBounds.height).toBeLessThanOrEqual(metrics.bottom);
		await create.click();
		await expect(page.getByRole("dialog").count()).resolves.toBe(1);
	}, true);
});

test("keeps the failed load notice inside the viewport with a reachable retry", async () => {
	await inboxFrame(
		async (page) => {
			const retry = page.getByRole("button", { name: "Try again" });
			await retry.waitFor();
			const box = await retry.boundingBox();
			const notice = await page.getByText("Inbox failed to load").boundingBox();
			if (!box || !notice) throw new Error("Failed load notice is not visible");
			expect(notice.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(1163);
			expect(box.y + box.height).toBeLessThanOrEqual(647);
		},
		false,
		false,
		true,
	);
});

test("keeps simultaneous refresh and save notices inside the scrollable message pane", async () => {
	await inboxFrame(async (page) => {
		await page.route("**/gotham/api/v1/**", (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }));
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh", exact: true }).click();
		await page.getByText("Could not refresh messages", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		await page.getByText("Could not save that change", { exact: true }).waitFor();
		for (const viewport of [{ width: 1163, height: 320 }, { width: 320, height: 540 }]) {
			await page.setViewportSize(viewport);
			const metrics = await page.locator(".gx-ib-list").evaluate((pane) => {
				const items = pane.querySelector<HTMLElement>(".gx-ib-items");
				if (!items) throw new Error("Message scroller missing");
				const bounds = pane.getBoundingClientRect();
				return { client: items.clientHeight, bottom: items.getBoundingClientRect().bottom, paneBottom: bounds.bottom, contained: [...pane.querySelectorAll(".gx-ib-stale")].every((notice) => items.contains(notice)) };
			});
			expect(metrics.client).toBeGreaterThan(0);
			expect(metrics.bottom).toBeLessThanOrEqual(metrics.paneBottom);
			expect(metrics.contained).toBe(true);
			await page.getByRole("button", { name: "Dismiss", exact: true }).scrollIntoViewIfNeeded();
			expect(await page.getByRole("button", { name: "Dismiss", exact: true }).isVisible()).toBe(true);
			await page.locator(".gx-ib-open").first().scrollIntoViewIfNeeded();
			const geometry = await page.locator(".gx-ib-list").evaluate((pane) => {
				const bounds = pane.getBoundingClientRect();
				const header = pane.querySelector(".gx-ib-list-head")?.getBoundingClientRect();
				const toolbar = pane.querySelector(".gx-ib-toolbar")?.getBoundingClientRect();
				const row = pane.querySelector(".gx-ib-open")?.getBoundingClientRect();
				if (!header || !toolbar || !row) throw new Error("Message pane controls missing");
				return { headerOffset: header.top - bounds.top, headerHeight: header.height, toolbarHeight: toolbar.height, rowTop: row.top, rowBottom: row.bottom, toolbarBottom: toolbar.bottom, paneBottom: bounds.bottom };
			});
			expect(geometry).toMatchObject({ headerOffset: 0, headerHeight: 38, toolbarHeight: 30 });
			expect(geometry.rowTop).toBeGreaterThanOrEqual(geometry.toolbarBottom);
			expect(geometry.rowBottom).toBeLessThanOrEqual(geometry.paneBottom);
		}
		await page.getByRole("button", { name: "Dismiss", exact: true }).click();
		expect(await page.getByText("Could not save that change", { exact: true }).count()).toBe(0);
		expect(await page.getByText("Could not refresh messages", { exact: true }).count()).toBe(1);
	});
});

test("keeps grouped feed sections and their headers within the side pane", async () => {
	await inboxFrame(async (page) => {
		await page.getByRole("button", { name: "Group by" }).click();
		await page.getByRole("menuitem", { name: "By feed" }).click();
		const side = await page.locator(".gx-ib-side").boundingBox();
		const heads = await page.locator(".gx-ib-group-head").all();
		if (!side || heads.length === 0) throw new Error("Grouped headers are not visible");
		for (const head of heads) {
			const box = await head.boundingBox();
			if (!box) throw new Error("Group header is not visible");
			expect(box.x).toBeGreaterThanOrEqual(side.x);
			expect(box.x + box.width).toBeLessThanOrEqual(side.x + side.width);
		}
	});
});

test("shows detail toolbar tooltips below the action bar inside the detail pane", async () => {
	await inboxFrame(async (page) => {
		await page.getByRole("button", { name: "Archive", exact: true }).hover();
		const tooltip = page.locator(".bp6-tooltip").first();
		await tooltip.waitFor();
		await page.waitForTimeout(300);
		const box = await tooltip.boundingBox();
		const bar = await page.locator(".gx-ib-detail-bar").boundingBox();
		const detail = await page.locator(".gx-ib-detail").boundingBox();
		if (!box || !bar || !detail) throw new Error("Tooltip is not visible");
		expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height - 8);
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(1163);
		expect(box.y + box.height).toBeLessThanOrEqual(detail.y + detail.height);
		await expect(tooltip.textContent()).resolves.toBe("Archive (e)");
	});
});

test("keeps the feed search header fixed when starred and archived views are shown at a short height", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 1163, height: 320 });
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByRole("menuitem", { name: "Show starred and archived" }).click();
		await page.getByRole("button", { name: /^Archived/ }).waitFor();
		const list = page.locator(".gx-ib-side-list");
		await list.evaluate((el) => {
			el.scrollTop = el.scrollHeight;
		});
		const head = await page.locator(".gx-ib-side-head").boundingBox();
		const frame = await page.locator(".gx-ib").boundingBox();
		if (!head || !frame) throw new Error("Feed header is not visible");
		expect(Math.round(head.y)).toBe(Math.round(frame.y));
		expect(Math.round(head.height)).toBe(38);
		const scrolls = await list.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollTop > 0);
		expect(scrolls).toBe(true);
	});
});

test("renders the new channel dialog on the dark blueprint surface", async () => {
	await inboxFrame(async (page) => {
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).first().click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: "Move to channel" }).hover();
		await page.locator(".bp6-menu-item", { hasText: /^New channel\.\.\.$/ }).click();
		await page.waitForFunction(() => {
			const dialog = document.querySelector(".bp6-dialog");
			return dialog ? Math.round(dialog.getBoundingClientRect().width) === 360 : false;
		});
		const surfaces = await page.locator(".bp6-dialog").evaluate((el) => {
			const header = el.querySelector(".bp6-dialog-header");
			if (!header) throw new Error("Dialog header is missing");
			return [getComputedStyle(el).backgroundColor, getComputedStyle(header).backgroundColor];
		});
		expect(surfaces).toEqual(["rgb(28, 33, 39)", "rgb(47, 52, 60)"]);
	});
});

test("switches between three panes and a stacked column at the 680px breakpoint", async () => {
	await inboxFrame(async (page) => {
		await page.setViewportSize({ width: 680, height: 540 });
		const sideAt = async () => {
			const side = await page.locator(".gx-ib-side").boundingBox();
			const list = await page.locator(".gx-ib-list").boundingBox();
			if (!side || !list) throw new Error("Panes are not visible");
			return { sideY: Math.round(side.y), listX: Math.round(list.x), sideWidth: Math.round(side.width) };
		};
		const wide = await sideAt();
		expect(wide.listX).toBeGreaterThan(0);
		expect(wide.sideWidth).toBeLessThan(680);
		await page.setViewportSize({ width: 679, height: 540 });
		const narrow = await sideAt();
		expect(narrow.listX).toBe(0);
		expect(narrow.sideWidth).toBe(679);
	});
});
