import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const origin = "http://localhost:8933";

const withInbox = async (visit: (page: Page) => Promise<void>, content: { board: string; title: string; watch?: boolean; crossing?: "enter" | "exit"; feed?: string; channel?: string } = { board: "Facilities", title: "Review inspection notes" }) => {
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
			if (path === "/gotham/api/users/me/prefs" && content.channel && content.feed) return route.fulfill({ json: { feedChannels: { [content.feed]: content.channel } } });
			if (path === "/gotham/api/v1/inboxmessages" && content.watch) return route.fulfill({ json: { data: [{ id: "watch", key: "watch", title: content.title, detail: "Object updated", from: content.board, feed: content.feed ?? "Object watch", app: "Dossier", at: "2023-06-15T19:59:00Z", href: "/workspace/dossier", alertType: content.crossing ? "geofence" : "object", transition: content.crossing, object: { type: "facilities", pk: "facility-1" }, before: { description: "inspection".repeat(40), name: "North Port" }, after: { description: "delivery".repeat(40), name: "North  Port" } }] } });
			if (path === "/gotham/api/v1/boards") {
				if (content.watch) return route.fulfill({ json: { data: [] } });
				return route.fulfill({ json: { data: [{ id: "board", name: content.board, cards: [{ id: "card", title: content.title, assignee: "reader", stage: "todo", created: "2023-06-15T19:59:00Z" }, { id: "second", title: "Confirm delivery", assignee: "reader", stage: "todo", created: "2023-06-14T19:59:00Z" }] }] } });
			}
			if (path === "/gotham/api/v1/notifications" && route.request().method() === "POST") {
				return route.fulfill({ json: { id: "state", ...route.request().postDataJSON() } });
			}
			if (content.watch && path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [{ apiName: "equipment", displayName: "Equipment".repeat(40), objectTypeApiName: "equipment" }] } });
			if (content.watch && path.endsWith("/links/equipment")) return route.fulfill({ json: { data: [{ __apiName: "equipment", __primaryKey: "equipment-1", __title: "Equipment".repeat(40) }] } });
			if (path.startsWith("/gotham/api/")) return route.fulfill({ json: { data: [] } });
			return route.abort();
		});
		await page.goto(`${origin}/workspace/inboxApp`);
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("heading", { name: content.title }).waitFor();
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		await visit(page);
	} finally {
		await browser.close();
		if (priorProduct !== "gotham") await setProduct(priorProduct);
	}
};

test("keeps Inbox rows compact and aligns unread badges and message text", async () => {
	await withInbox(async (page) => {
		const box = async (selector: string) => {
			const bounds = await page.locator(selector).first().boundingBox();
			if (!bounds) throw new Error(`${selector} is not visible`);
			return bounds;
		};
		expect((await box(".gx-ib-feedsearch input")).height).toBe(26);
		const search = page.getByRole("textbox", { name: "Search for feeds" });
		const searchStyle = await search.evaluate((element) => {
			const style = getComputedStyle(element);
			return { fontSize: style.fontSize, radius: style.borderRadius, background: style.backgroundColor, placeholder: getComputedStyle(element, "::placeholder").color };
		});
		expect(searchStyle.fontSize).toBe("12px");
		expect(searchStyle.radius).toBe("2px");
		expect(searchStyle.background).toBe("rgb(29, 32, 39)");
		expect(searchStyle.placeholder).toBe("rgb(130, 135, 145)");
		expect((await box(".gx-ib-feedsearch > .bp6-icon svg")).width).toBe(14);
		expect(await search.evaluate((element) => getComputedStyle(element).boxShadow)).toContain("rgb(60, 63, 70)");
		await search.focus();
		expect(await search.evaluate((element) => getComputedStyle(element).boxShadow)).not.toContain("rgb(60, 63, 70)");
		await search.fill("Workbench");
		expect(await search.inputValue()).toBe("Workbench");
		await search.fill("");
		expect((await box(".gx-ib-view")).height).toBe(28);
		const all = page.getByRole("button", { name: /^All messages/ });
		expect(await all.evaluate((element) => [getComputedStyle(element).fontSize, getComputedStyle(element).paddingLeft])).toEqual(["12px", "8px"]);
		const requests = page.getByRole("button", { name: /^Requests/ });
		expect(await requests.evaluate((element) => getComputedStyle(element).fontSize)).toBe("11px");
		expect(await requests.evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("20px");
		await requests.hover();
		expect(await requests.evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("20px");
		expect((await box(".gx-ib-count")).height).toBe(16);
		expect((await box(".gx-ib-open")).height).toBe(64);
		const view = await box(".gx-ib-view");
		const count = await box(".gx-ib-count");
		expect(Math.round(view.x + view.width - count.x - count.width)).toBe(12);
		const sender = await box(".gx-ib-from");
		const rowFonts = await page.locator(".gx-ib-open").first().evaluate((element) => [".gx-ib-from", ".gx-ib-subject"].map((selector) => {
			const label = element.querySelector(selector);
			if (!label) throw new Error(`Missing message label ${selector}`);
			return getComputedStyle(label).fontSize;
		}));
		expect(rowFonts[0]).toBe("12px");
		expect(rowFonts[1]).toBe("12px");
		const unreadDot = page.locator(".gx-ib-dot").first();
		const gap = await unreadDot.evaluate((element) => {
			const sender = element.parentElement?.querySelector(".gx-ib-from") as HTMLElement | null;
			if (!sender) throw new Error("Inbox sender must be visible");
			return sender.getBoundingClientRect().x - element.getBoundingClientRect().x - element.offsetWidth + new DOMMatrixReadOnly(getComputedStyle(element).transform).m41;
		});
		expect(Math.round(gap)).toBe(13);
		const dates = await page.locator(".gx-ib-date").evaluateAll((elements) => elements.map((element) => {
			const { fontSize, letterSpacing } = getComputedStyle(element);
			return { fontSize, letterSpacing };
		}));
		expect(dates).toEqual(["-0.5px", "-0.5px"].map((letterSpacing) => ({ fontSize: "11px", letterSpacing })));
		expect(sender.width).toBeGreaterThan(0);
	});
});

test("wraps long titles, sender values and message text inside the detail pane", async () => {
	await withInbox(async (page) => {
		await page.setViewportSize({ width: 900, height: 480 });
		const source = page.locator(".gx-ib-from").first();
		const row = page.locator(".gx-ib-open").first();
		const sourceBounds = await source.boundingBox();
		const rowBounds = await row.boundingBox();
		if (!sourceBounds || !rowBounds) throw new Error("Inbox source row must be visible");
		expect(sourceBounds.x + sourceBounds.width).toBeLessThanOrEqual(rowBounds.x + rowBounds.width);
		const subject = row.locator(".gx-ib-subject");
		expect(await subject.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
		expect(await subject.evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
		expect(await subject.getAttribute("title")).toBe("inspection".repeat(40));
		const name = source.locator(".gx-ib-source-name");
		const truncation = await name.evaluate((element) => ({ width: element.clientWidth, content: element.scrollWidth, overflow: getComputedStyle(element).textOverflow }));
		expect(truncation.width).toBeGreaterThan(0);
		expect(truncation.content).toBeGreaterThan(truncation.width);
		expect(truncation.overflow).toBe("ellipsis");
		expect(await name.getAttribute("title")).toBe("inspection".repeat(40));
		const listWidth = await page.locator(".gx-ib-items").evaluate((element) => ({ width: element.clientWidth, content: element.scrollWidth }));
		expect(listWidth.content).toBeLessThanOrEqual(listWidth.width);
		const dimensions = await page.locator(".gx-ib-body").evaluate((element) => ({ width: element.clientWidth, contentWidth: element.scrollWidth }));
		expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.width);
		for (const selector of [".gx-ib-body h2", ".gx-ib-body dd", ".gx-ib-message"]) {
			const text = await page.locator(selector).first().textContent();
			expect(text).toContain("inspection".repeat(40));
		}
	}, { board: "inspection".repeat(40), title: "inspection".repeat(40) });
});

for (const crossing of ["enter", "exit"] as const) {
	test(`shows the stored ${crossing} in the geofence items table`, async () => {
		const title = crossing === "enter" ? "Delivery van 21" : "Warehouse".repeat(40);
		await withInbox(async (page) => {
			await page.setViewportSize({ width: 680, height: 480 });
			const table = page.getByRole("table", { name: "Items", exact: true });
			expect(await table.getByRole("columnheader").allTextContents()).toEqual(["Item", "Event"]);
			const cells = table.getByRole("cell");
			expect(await cells.allTextContents()).toEqual([title, crossing === "enter" ? "Entered" : "Exited"]);
			expect(await cells.evaluateAll((elements) => elements.every((element) => element.scrollWidth <= element.clientWidth))).toBe(true);
			expect(await page.locator(".gx-ib-body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		}, { board: "Depot boundary", title, watch: true, crossing });
	});
}

test("contains watched-object metadata and long property values inside the detail body", async () => {
	await withInbox(async (page) => {
		await page.setViewportSize({ width: 320, height: 480 });
		const body = page.locator(".gx-ib-body");
		const table = page.getByRole("table", { name: "Property changes" });
		await table.waitFor();
		const dimensions = await body.evaluate((element) => ({ width: element.clientWidth, content: element.scrollWidth }));
		expect(dimensions.content).toBeLessThanOrEqual(dimensions.width);
		for (const cell of await table.locator("td").all()) {
			expect(await cell.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		}
		const label = await page.locator(".gx-ib-watch-object dt").first().boundingBox();
		const value = await page.locator(".gx-ib-watch-object dd").first().boundingBox();
		if (!label || !value) throw new Error("Watch metadata must be visible");
		expect(label.x + label.width).toBeLessThanOrEqual(value.x);
		expect(await table.locator("del").first().textContent()).toBe("inspection".repeat(40));
		expect(await table.locator("ins").first().textContent()).toBe("delivery".repeat(40));
		expect(await table.locator("tr", { hasText: "Name" }).locator("del").evaluate((element) => getComputedStyle(element).whiteSpace)).toBe("pre-wrap");
		expect(await table.locator("tr", { hasText: "Name" }).locator("ins").evaluate((element) => getComputedStyle(element).whiteSpace)).toBe("pre-wrap");
		expect(await table.locator("tr", { hasText: "Name" }).locator("ins").textContent()).toBe("North  Port");
		const history = page.getByRole("tab", { name: "History (1)" });
		await history.click();
		expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		await page.evaluate(async () => {
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
			const underline = document.querySelector(".gx-ib-watch .bp6-tab-indicator-wrapper");
			await Promise.all((underline?.getAnimations() ?? []).map((animation) => animation.finished.catch(() => undefined)));
		});
		const indicator = page.locator(".gx-ib-watch .bp6-tab-indicator");
		const historyBox = await history.boundingBox();
		const indicatorBox = await indicator.boundingBox();
		if (!historyBox || !indicatorBox) throw new Error("History indicator must be visible");
		expect(Math.abs(indicatorBox.x - historyBox.x)).toBeLessThan(1);
		expect(Math.abs(indicatorBox.width - historyBox.width)).toBeLessThan(1);
		await page.getByRole("tab", { name: "Linked objects", exact: true }).click();
		const linked = page.locator(".gx-ib-watch-links a");
		await linked.waitFor();
		expect(await linked.textContent()).toBe("Equipment".repeat(40));
		expect(await linked.getAttribute("href")).toBe("/workspace/dossier?object=equipment%2Fequipment-1");
		expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
	}, { board: "Facilities", title: "W".repeat(100), watch: true });
});

test("keeps watch tabs reachable inside the detail pane at the desktop breakpoint", async () => {
	await withInbox(async (page) => {
		await page.setViewportSize({ width: 680, height: 400 });
		const body = page.locator(".gx-ib-body");
		expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		const properties = page.getByRole("tab", { name: "Properties" });
		expect(await properties.evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
		const tab = page.getByRole("tab", { name: "Linked objects", exact: true });
		const pane = await page.locator(".gx-ib-detail").boundingBox();
		const tabBox = await tab.boundingBox();
		if (!pane || !tabBox) throw new Error("Watch tabs must be visible");
		expect(tabBox.x + tabBox.width).toBeLessThanOrEqual(pane.x + pane.width);
		await tab.click();
		await page.locator(".gx-ib-watch-links a").waitFor();
	}, { board: "Facilities", title: "Object updated", watch: true });
});

test("keeps the selected watch underline aligned after tabs wrap and unwrap", async () => {
	await withInbox(async (page) => {
		const linkRequests: string[] = [];
		page.on("request", (request) => {
			const path = new URL(request.url()).pathname;
			if (path.endsWith("/outgoingLinkTypes") || path.endsWith("/links/equipment")) linkRequests.push(path);
		});
		const selected = page.getByRole("tab", { name: "Linked objects", exact: true });
		await selected.click();
		await page.locator(".gx-ib-watch-links a").waitFor();
		const firstTab = page.getByRole("tab", { name: "Properties" });
		for (const width of [1163, 680, 1163]) {
			await page.setViewportSize({ width, height: 647 });
			await page.evaluate(async () => {
				await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
				const underline = document.querySelector(".gx-ib-watch .bp6-tab-indicator-wrapper");
				await Promise.all((underline?.getAnimations() ?? []).map((animation) => animation.finished.catch(() => undefined)));
			});
			const bounds = await selected.boundingBox();
			const underline = await page.locator(".gx-ib-watch .bp6-tab-indicator").boundingBox();
			if (!bounds || !underline) throw new Error("Selected tab and underline must be visible");
			expect(Math.abs(underline.x - bounds.x)).toBeLessThan(1);
			expect(Math.abs(underline.y + underline.height - bounds.y - bounds.height)).toBeLessThan(1);
			expect(Math.abs(underline.width - bounds.width)).toBeLessThan(1);
			const first = await firstTab.boundingBox();
			if (!first) throw new Error("First tab must be visible");
			expect(bounds.y > first.y + 1).toBe(width === 680);
			expect(await selected.getAttribute("aria-selected")).toBe("true");
			expect(await selected.evaluate((element) => document.activeElement === element)).toBe(true);
		}
		expect(linkRequests.map((path) => path.split("/").at(-1))).toEqual(["outgoingLinkTypes", "equipment"]);
	}, { board: "Facilities", title: "Object updated", watch: true });
});

test("realigns the watch underline when tab text metrics change without resizing", async () => {
	await withInbox(async (page) => {
		const tab = page.getByRole("tab", { name: "History (1)", exact: true });
		await tab.click();
		for (const fontSize of ["16px", "12px"]) {
			await page.locator(".gx-ib-watch .bp6-tab").evaluateAll((tabs, size) => {
				for (const tab of tabs) (tab as HTMLElement).style.fontSize = size;
			}, fontSize);
			await page.evaluate(async () => {
				await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
				const indicator = document.querySelector(".gx-ib-watch .bp6-tab-indicator-wrapper");
				await Promise.all((indicator?.getAnimations() ?? []).map((animation) => animation.finished.catch(() => undefined)));
			});
			const expected = await tab.boundingBox();
			const actual = await page.locator(".gx-ib-watch .bp6-tab-indicator").boundingBox();
			if (!expected || !actual) throw new Error("History indicator must be visible");
			expect(Math.abs(actual.x - expected.x)).toBeLessThan(1);
			expect(Math.abs(actual.width - expected.width)).toBeLessThan(1);
			expect(await tab.getAttribute("aria-selected")).toBe("true");
			expect(await tab.evaluate((element) => document.activeElement === element)).toBe(true);
		}
	}, { board: "Facilities", title: "Object updated", watch: true });
});

test("respects reduced motion when moving the watch tab underline", async () => {
	await withInbox(async (page) => {
		const indicator = page.locator(".gx-ib-watch .bp6-tab-indicator-wrapper");
		await page.getByRole("tab", { name: "History (1)" }).click();
		expect(await indicator.evaluate((element) => getComputedStyle(element).transitionDuration)).toBe("0.2s");
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.getByRole("tab", { name: "Properties", exact: true }).click();
		expect(await indicator.evaluate((element) => getComputedStyle(element).transitionDuration)).toBe("0s");
		await page.emulateMedia({ reducedMotion: "no-preference" });
		expect(await indicator.evaluate((element) => getComputedStyle(element).transitionDuration)).toBe("0.2s");
	}, { board: "Facilities", title: "Object updated", watch: true });
});

test("contains long grouped feed names and unmatched filter descriptions", async () => {
	const feed = `Feed${"W".repeat(150)}`;
	await withInbox(async (page) => {
		await page.getByRole("button", { name: "Group by" }).click();
		await page.getByRole("menuitem", { name: "By feed" }).click();
		const items = page.locator(".gx-ib-items");
		expect(await page.locator(".gx-ib-section").textContent()).toBe(feed);
		expect(await items.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		await page.getByRole("button", { name: "Filters (0)" }).click();
		const query = "X".repeat(150);
		await page.getByRole("textbox", { name: "Filter messages" }).fill(query);
		await page.keyboard.press("Escape");
		await page.locator(".gx-ib-items .bp6-non-ideal-state").waitFor();
		expect(await items.textContent()).toContain(query);
		expect(await items.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
	}, { board: "Facilities", title: "Object updated", watch: true, feed });
});

test("exposes the full name of a truncated feed", async () => {
	const feed = `Feed${"W".repeat(150)}`;
	await withInbox(async (page) => {
		const label = page.locator(".gx-ib-feed .gx-ib-view-name").filter({ hasText: feed });
		expect(await label.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
		expect(await label.evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
		expect(await label.getAttribute("title")).toBe(feed);
		await label.click();
		const heading = page.locator(".gx-ib-list-head > span").first();
		expect(await heading.textContent()).toBe(feed);
		expect(await heading.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
		expect(await heading.getAttribute("title")).toBe(feed);
	}, { board: "Facilities", title: "Object updated", watch: true, feed });
});

test("exposes the full name of a truncated channel group", async () => {
	const channel = `Channel${"W".repeat(53)}`;
	await withInbox(async (page) => {
		const group = page.getByRole("button", { name: channel });
		const label = group.locator(".gx-ib-view-name");
		expect(await label.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
		expect(await label.evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
		expect(await label.getAttribute("title")).toBe(channel);
		await group.click();
		expect(await group.getAttribute("aria-expanded")).toBe("false");
	}, { board: "Facilities", title: "Object updated", watch: true, feed: "Object watch", channel });
});

test("contains long feed labels inside the message context menu", async () => {
	const feed = `Feed${"W".repeat(150)}`;
	await withInbox(async (page) => {
		await page.locator(".gx-ib-item").first().click({ button: "right" });
		const menu = page.locator(".gx-ib-menu").last();
		await menu.waitFor();
		expect(await menu.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		const menuBox = await menu.boundingBox();
		if (!menuBox) throw new Error("Message context menu must be visible");
		expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(1163);
		await page.keyboard.press("Escape");
	}, { board: "Facilities", title: "Object updated", watch: true, feed });
});

test("shows a compact source badge and aligned date in selected message details", async () => {
	await withInbox(async (page) => {
		const title = page.locator(".gx-ib-detail-title");
		const heading = title.locator("h2");
		const date = title.locator("time.gx-ib-muted");
		expect(await date.getAttribute("datetime")).toBe("2023-06-15T19:59:00Z");
		expect(await date.getAttribute("title")).toBe(await page.evaluate(() => new Date("2023-06-15T19:59:00Z").toLocaleString()));
		const terms = page.locator(".gx-ib-body > dl > dt");
		expect(await terms.evaluateAll((elements) => elements.map((element) => getComputedStyle(element).fontSize))).toEqual(["12px", "12px"]);
		const badge = page.locator(".gx-ib-body dd .gx-ib-icon");
		expect(await badge.evaluate((element) => getComputedStyle(element).width)).toBe("16px");
		expect(await heading.evaluate((element) => getComputedStyle(element).fontSize)).toBe("14px");
		expect(await heading.evaluate((element) => getComputedStyle(element).lineHeight)).toBe("20.5625px");
		const box = await heading.boundingBox();
		const dateBox = await date.boundingBox();
		if (!box || !dateBox) throw new Error("Inbox detail title and date must be visible");
		expect(Math.abs(box.y - dateBox.y)).toBeLessThan(8);
		expect(await page.locator(".gx-ib-body dd").first().textContent()).toContain("Facilities");
		if (process.env.INBOX_DETAIL_SCREENSHOT) await page.locator(".gx-ib").screenshot({ path: process.env.INBOX_DETAIL_SCREENSHOT });
		if (process.env.INBOX_DETAIL_CSS && process.env.INBOX_DETAIL_STYLED_SCREENSHOT) {
			await page.addStyleTag({ content: await Bun.file(process.env.INBOX_DETAIL_CSS).text() });
			await page.locator(".gx-ib").screenshot({ path: process.env.INBOX_DETAIL_STYLED_SCREENSHOT });
		}
	});
});

test("keeps the compact Open action vertically inside the narrow detail toolbar", async () => {
	await withInbox(async (page) => {
		await page.setViewportSize({ width: 680, height: 400 });
		await page.addStyleTag({ content: ".gx-ib-side{width:190px!important;min-width:190px!important}.gx-ib-list{width:260px!important;min-width:260px!important}.gx-ib-detail-bar{height:38px!important;flex-shrink:0!important}" });
		const bar = await page.locator(".gx-ib-detail-bar").boundingBox();
		const button = await page.getByRole("button", { name: "Open in Workbench" }).boundingBox();
		if (!bar || !button) throw new Error("Narrow Inbox detail controls must be visible");
		expect(button.y).toBeGreaterThanOrEqual(bar.y);
		expect(button.y + button.height).toBeLessThanOrEqual(bar.y + bar.height);
		expect(button.height).toBe(22);
	});
});

test("contains Filters popover at 200 pixels without clipping its input", async () => {
	await withInbox(async (page) => {
		await page.setViewportSize({ width: 200, height: 480 });
		await page.getByRole("button", { name: "Filters (0)" }).click();
		const filter = page.locator(".gx-ib-filterbox");
		const bounds = await filter.boundingBox();
		if (!bounds) throw new Error("Filters must be visible");
		expect(bounds.x).toBeGreaterThanOrEqual(0);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(200);
		expect(await filter.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		const input = page.getByRole("textbox", { name: "Filter messages" });
		await input.fill("inspection");
		expect(await input.inputValue()).toBe("inspection");
	});
});

test("keeps the Open action label inside its button at 200 pixels", async () => {
	await withInbox(async (page) => {
		await page.setViewportSize({ width: 200, height: 480 });
		const open = page.getByRole("button", { name: "Open in Workbench" });
		await open.scrollIntoViewIfNeeded();
		const sizes = await open.evaluate((element) => ({ height: element.clientHeight, content: element.scrollHeight }));
		expect(sizes.content).toBeLessThanOrEqual(sizes.height);
		const label = open.locator(".bp6-button-text");
		expect(await label.textContent()).toBe("Open in Workbench");
		expect(await label.evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
		expect(await open.getAttribute("title")).toBe("Open in Workbench");
		const bar = await page.locator(".gx-ib-detail-bar").boundingBox();
		const button = await open.boundingBox();
		if (!bar || !button) throw new Error("Inbox detail action must be visible");
		expect(button.x + button.width).toBeLessThanOrEqual(bar.x + bar.width);
		expect(button.y).toBeGreaterThanOrEqual(bar.y);
		expect(button.y + button.height).toBeLessThanOrEqual(bar.y + bar.height);
	});
});

test("uses compact Inbox toolbar buttons at the reference size", async () => {
	await withInbox(async (page) => {
		for (const selector of [".gx-ib-side-head .bp6-button", ".gx-ib-list-head .bp6-button"]) {
			const button = page.locator(selector).first();
			expect(await button.evaluate((element) => getComputedStyle(element).height)).toBe("24px");
			expect(await button.evaluate((element) => getComputedStyle(element).borderRadius)).toBe("2px");
		}
		const settings = page.getByRole("button", { name: "Inbox settings" });
		const settingsIcon = await settings.locator("svg").boundingBox();
		const sideHead = await page.locator(".gx-ib-side-head").boundingBox();
		if (!settingsIcon || !sideHead) throw new Error("Inbox settings icon must be visible");
		expect(Math.round(settingsIcon.x - sideHead.x)).toBe(164);
		expect(Math.round(settingsIcon.y - sideHead.y)).toBe(10);
		const listTitle = page.locator(".gx-ib-list-head > span:first-child");
		expect(await listTitle.textContent()).toBe("All messages");
		expect(await listTitle.evaluate((element) => getComputedStyle(element).fontSize)).toBe("13px");
		const listAction = page.getByRole("button", { name: "List actions" });
		const listIcon = await listAction.locator("svg").boundingBox();
		const listHead = await page.locator(".gx-ib-list-head").boundingBox();
		if (!listIcon || !listHead) throw new Error("List actions icon must be visible");
		expect(Math.round(listIcon.x - listHead.x)).toBe(287);
		expect(Math.round(listIcon.y - listHead.y)).toBe(11);
		const archive = page.getByRole("button", { name: "Archive" });
		const archiveBox = await archive.boundingBox();
		const star = page.getByRole("button", { name: "Star" });
		const starBox = await star.boundingBox();
		const unread = page.getByRole("button", { name: "Mark as unread" });
		const unreadBox = await unread.boundingBox();
		if (!archiveBox || !starBox || !unreadBox) throw new Error("Inbox triage actions must be visible");
		const archiveIcon = await archive.locator("svg").boundingBox();
		const starIcon = await star.locator("svg").boundingBox();
		const unreadIcon = await unread.locator("svg").boundingBox();
		if (!archiveIcon || !starIcon || !unreadIcon) throw new Error("Inbox triage icons must be visible");
		expect(Math.round(archiveIcon.y - archiveBox.y)).toBe(3);
		expect(Math.round(starIcon.y - starBox.y)).toBe(3);
		expect(Math.round(unreadIcon.y - unreadBox.y)).toBe(3);
		expect(starBox.x - archiveBox.x).toBe(27);
		expect(unreadBox.x - starBox.x).toBe(27);
		expect(await archive.evaluate((element) => getComputedStyle(element).height)).toBe("22px");
		expect(await archive.evaluate((element) => getComputedStyle(element).borderRadius)).toBe("4px");
		expect(await archive.locator("svg").evaluate((element) => getComputedStyle(element).width)).toBe("12px");
		const grouping = page.getByRole("button", { name: "Group by" });
		const groupIcon = await grouping.locator(".bp6-icon-list svg").boundingBox();
		const groupLabel = await grouping.locator(".bp6-button-text").boundingBox();
		if (!groupIcon || !groupLabel) throw new Error("Inbox grouping control must be visible");
		expect(groupIcon).toMatchObject({ width: 12, height: 12 });
		expect(Math.round(groupIcon.x)).toBe(422);
		expect(groupIcon.x + groupIcon.width).toBeLessThanOrEqual(groupLabel.x);
		const filter = page.getByRole("button", { name: "Filters (0)" });
		const filterIcon = await filter.locator("svg").boundingBox();
		const toolbar = await page.locator(".gx-ib-toolbar").boundingBox();
		if (!filterIcon || !toolbar) throw new Error("Inbox filter icon must be visible");
		expect(await page.locator(".gx-ib-toolbar").evaluate((element) => getComputedStyle(element).paddingRight)).toBe("12px");
		expect(Math.round(filterIcon.x - toolbar.x)).toBe(16);
		expect(await filter.evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("2px");
		expect(await filter.locator("svg").evaluate((element) => getComputedStyle(element).width)).toBe("12px");
		const filterText = filter.locator(".bp6-button-text");
		expect(await filterText.evaluate((element) => getComputedStyle(element).transform)).toBe("matrix(1, 0, 0, 1, -7, 1)");
		const filterTextBox = await filterText.boundingBox();
		if (!filterTextBox) throw new Error("Inbox filter label must be visible");
		expect(filterTextBox.x).toBeGreaterThanOrEqual(filterIcon.x + filterIcon.width);
		await filter.click();
		await page.getByRole("textbox", { name: "Filter messages" }).waitFor({ state: "visible" });
		const open = page.getByRole("button", { name: "Open in Workbench" });
		expect(await open.evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
		const icon = open.locator("svg");
		expect(await icon.evaluate((element) => getComputedStyle(element).width)).toBe("12px");
		await page.getByRole("button", { name: "Star" }).click();
		await page.getByRole("button", { name: "Unstar" }).waitFor();
	});
});
