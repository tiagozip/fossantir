import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let page: Page;

beforeAll(async () => {
	server = await startServer(`fossantir_test_gaia_detail_${process.pid}`, {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "gaia-detail-test",
	});
	const { cookie } = await login(server.origin, "admin", "gaia-detail-test");
	await fetch(`${server.origin}/fossantir/api/admin/product`, {
		method: "PUT",
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: JSON.stringify({ product: "gotham" }),
	});
	browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
	const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
	await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
	page = await context.newPage();
	await page.goto(`${server.origin}/workspace/gaiaHomeApp`);
	await page.getByRole("button", { name: "Expand Airport", exact: true }).waitFor();
}, 240_000);

const showLayers = async () => {
	await page.getByRole("button", { name: "Expand Airport", exact: true }).waitFor();
	const hidden = page.locator(".gx-tree-status[aria-label^='Show ']");
	while (await hidden.count()) await hidden.first().press("Enter");
};

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

test("layer tree keeps full labels when compact rows truncate", async () => {
	const layer = page.locator(".gx-tree-row").filter({ has: page.getByRole("button", { name: "Expand Airport", exact: true }) }).locator(".gx-tree-label");
	expect(await layer.getAttribute("title")).toBe((await layer.innerText()).trim());
	await page.getByRole("button", { name: "Expand Airport", exact: true }).click();
	const object = page.locator(".gx-tree-child .gx-tree-label").first();
	const fullLabel = "Long airport label ".repeat(30);
	await object.evaluate((element, text) => { element.textContent = text; element.title = text; }, fullLabel);
	const dimensions = await object.evaluate((element) => ({ width: element.clientWidth, scroll: element.scrollWidth }));
	expect(dimensions.scroll).toBeGreaterThan(dimensions.width);
	expect(await object.getAttribute("title")).toBe(fullLabel);
	await page.getByRole("button", { name: "Collapse Airport", exact: true }).click();
});

test("selection keeps long titles inside the pane and de-emphasizes the type", async () => {
	await page.getByRole("button", { name: "Expand Airport", exact: true }).click();
	await page.locator(".gx-tree-child").first().click();
	const title = page.locator(".gx-sel-title");
	const subtitle = page.locator(".gx-sel-subtitle");
	await title.evaluate((el) => {
		el.textContent = "A".repeat(120);
	});
	const result = await title.evaluate((el) => {
		const pane = el.closest(".gx-sel")!.getBoundingClientRect();
		const bounds = el.getBoundingClientRect();
		return { paneRight: pane.right, titleRight: bounds.right, height: bounds.height, titleColor: getComputedStyle(el).color };
	});
	expect(result.titleRight).toBeLessThanOrEqual(result.paneRight);
	expect(result.height).toBeGreaterThan(20);
	expect(await subtitle.evaluate((el) => getComputedStyle(el).color)).not.toBe(result.titleColor);
});

test("selection contains unbroken type and property labels", async () => {
	await page.goto(`${server.origin}/workspace/gaiaHomeApp`);
	await page.getByRole("button", { name: "Expand Airport", exact: true }).click();
	await page.locator(".gx-tree-child").first().click();
	const selection = page.getByRole("complementary", { name: "Selection" });
	const subtitle = selection.locator(".gx-sel-subtitle");
	const property = selection.locator(".gx-sel-prop-label").first();
	const originalSubtitle = await subtitle.innerText();
	const originalProperty = await property.innerText();
	try {
		await subtitle.evaluate((element) => { element.textContent = "LongObjectType".repeat(50); });
		await property.evaluate((element) => { element.textContent = "LongPropertyLabel".repeat(50); });
		for (const width of [1280, 800, 640]) {
			await page.setViewportSize({ width, height: 720 });
			const bounds = await selection.locator(".gx-sel-scroll").evaluate((element) => ({ width: element.clientWidth, scroll: element.scrollWidth }));
			expect(bounds.scroll).toBeLessThanOrEqual(bounds.width);
		}
	} finally {
		await subtitle.evaluate((element, text) => { element.textContent = text; }, originalSubtitle);
		await property.evaluate((element, text) => { element.textContent = text; }, originalProperty);
		await page.setViewportSize({ width: 1280, height: 720 });
	}
});

test("selection summary retains full values when compact rows truncate", async () => {
	const summary = page.locator(".gx-sel-kv");
	const values = summary.locator("dd");
	for (let index = 0; index < (await values.count()); index++) {
		const value = values.nth(index);
		const text = (await value.innerText()).trim();
		expect(await value.getAttribute("title")).toBe(text === "…" ? "Loading" : text);
	}
	const primaryKey = summary.locator("div").filter({ hasText: /^Primary key/ }).locator("dd");
	const fullKey = "airport-primary-key-".repeat(30);
	await primaryKey.evaluate((element, text) => { element.textContent = text; element.title = text; }, fullKey);
	const dimensions = await primaryKey.evaluate((element) => ({ width: element.clientWidth, scroll: element.scrollWidth }));
	expect(dimensions.scroll).toBeGreaterThan(dimensions.width);
	expect(await primaryKey.getAttribute("title")).toBe(fullKey);
});

test("copies a selected object's property value", async () => {
	await page.evaluate(() => {
		Object.defineProperty(navigator, "clipboard", { value: { writeText: (value: string) => { (window as unknown as { copied: string }).copied = value; return Promise.resolve(); } }, configurable: true });
	});
	const property = page.locator(".gx-sel-prop").first();
	const value = await property.locator(".gx-sel-prop-value").innerText();
	await property.getByRole("button", { name: /^Copy / }).click();
	expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(value);
});

test("reports a denied clipboard write and clears the error on retry", async () => {
	await page.evaluate(() => {
		let denied = true;
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: async () => {
				if (!denied) return;
				denied = false;
				throw new DOMException("Write denied", "NotAllowedError");
			} },
		});
	});
	const properties = page.getByRole("complementary", { name: "Selection" });
	const copy = properties.locator(".gx-sel-prop").first().getByRole("button", { name: /^Copy / });
	await copy.focus();
	await copy.press("Enter");
	const alert = properties.getByRole("alert");
	await alert.getByText(/^Could not copy /).waitFor();
	await copy.press("Enter");
	await alert.waitFor({ state: "hidden" });
});

test("clipboard errors do not follow the user to another selection", async () => {
	await page.evaluate(() => {
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: async () => { throw new DOMException("Write denied", "NotAllowedError"); } },
		});
	});
	const selection = page.getByRole("complementary", { name: "Selection" });
	await selection.locator(".gx-sel-prop").first().getByRole("button", { name: /^Copy / }).click();
	const alert = selection.getByRole("alert");
	await alert.waitFor();
	await page.locator(".gx-tree-child").nth(1).click();
	await alert.waitFor({ state: "hidden" });
});

test("clipboard denial stays beside the triggering property in a short pane", async () => {
	await page.setViewportSize({ width: 1280, height: 480 });
	try {
		await page.evaluate(() => {
			Object.defineProperty(navigator, "clipboard", {
				configurable: true,
				value: { writeText: async () => { throw new DOMException("Write denied", "NotAllowedError"); } },
			});
		});
		const selection = page.getByRole("complementary", { name: "Selection" });
		await selection.getByRole("button", { name: "Additional properties" }).click();
		const property = selection.locator(".gx-sel-prop").nth(2);
		const copy = property.getByRole("button", { name: /^Copy / });
		await copy.scrollIntoViewIfNeeded();
		await copy.click();
		const alert = selection.getByRole("alert");
		await alert.waitFor();
		const bounds = await alert.evaluate((element) => {
			const scroll = element.closest(".gx-sel-scroll")!.getBoundingClientRect();
			const alert = element.getBoundingClientRect();
			return { top: alert.top, bottom: alert.bottom, scrollTop: scroll.top, scrollBottom: scroll.bottom };
		});
		expect(bounds.top).toBeGreaterThanOrEqual(bounds.scrollTop);
		expect(bounds.bottom).toBeLessThanOrEqual(bounds.scrollBottom);
		expect(await property.getByRole("alert").count()).toBe(1);
		expect(await copy.evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		await page.setViewportSize({ width: 1280, height: 720 });
	}
});

test("globe Board shows saved-list failure and retries", async () => {
	let attempts = 0;
	let polls = 0;
	let failing = true;
	await page.route("**/gotham/api/v1/inboxmessages", async (route) => {
		polls++;
		await route.fallback();
	});
	await page.route("**/gotham/api/v1/rooms", async (route) => {
		polls++;
		await route.fallback();
	});
	await page.route("**/gotham/api/v1/boards", async (route) => {
		attempts++;
		if (failing) {
			await route.fulfill({ status: 503, body: "unavailable" });
			return;
		}
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) });
	});
	await page.goto(`${server.origin}/workspace/gaiaHomeApp?mode=globe`);
	await page.getByRole("button", { name: "Board", exact: true }).click();
	const board = page.getByRole("complementary", { name: "Board" });
	const alert = board.getByRole("alert");
	await alert.getByText("Could not load board.").waitFor();
	expect(await board.getByText("Unavailable", { exact: true }).count()).toBe(2);
	failing = false;
	const attemptsBeforeRetry = attempts;
	const pollsBeforeRetry = polls;
	expect(attemptsBeforeRetry).toBeGreaterThanOrEqual(1);
	await alert.getByRole("button", { name: "Retry" }).click();
	await board.locator(".gx-bp-card").first().waitFor();
	expect(attempts - attemptsBeforeRetry - (polls - pollsBeforeRetry)).toBe(1);
	expect(await board.getByRole("alert").count()).toBe(0);
	await page.unroute("**/gotham/api/v1/boards");
	await page.unroute("**/gotham/api/v1/inboxmessages");
	await page.unroute("**/gotham/api/v1/rooms");
});

test("globe Board cards contain long names without horizontal overflow", async () => {
	await page.goto(`${server.origin}/workspace/gaiaHomeApp?mode=globe`);
	await page.getByRole("button", { name: "Board", exact: true }).click();
	const card = page.locator(".gx-bp-card").first();
	await card.waitFor();
	const originalSubtitle = await card.locator(".gx-bp-card-sub").innerText();
	expect(await card.locator(".gx-bp-card-sub").getAttribute("title")).toBe(originalSubtitle.replace(/\s+/g, " ").trim());
	expect(await card.locator(".gx-bp-card-title").getAttribute("title")).toBe((await card.locator(".gx-bp-card-title").innerText()).replace(/\s+/g, " ").trim());
	await card.locator(".gx-bp-card-title b").evaluate((el) => { el.textContent = "Long board card title ".repeat(30); });
	const heading = await card.evaluate((el) => {
		const label = el.querySelector(".gx-bp-card-title")!;
		const badge = el.querySelector(".gx-bp-p")!;
		return { labelRight: label.getBoundingClientRect().right, badgeLeft: badge.getBoundingClientRect().left, labelScroll: label.scrollWidth, labelWidth: label.clientWidth };
	});
	expect(heading.labelRight).toBeLessThanOrEqual(heading.badgeLeft);
	expect(heading.labelScroll).toBeGreaterThan(heading.labelWidth);
	await card.evaluate((el) => {
		el.querySelector(".gx-bp-assignee")!.textContent = "A".repeat(140);
		el.querySelector(".gx-bp-mark")!.textContent = "LongObjectType".repeat(20);
		el.querySelector(".gx-bp-card-sub")!.textContent = "Long display type".repeat(30);
	});
	const dimensions = await card.evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
	expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width);
	expect(await card.locator(".gx-bp-card-sub").innerText()).toBe("Long display type".repeat(30));
	await card.focus();
	await card.press("Enter");
	expect(await card.evaluate((el) => el.classList.contains("gx-on"))).toBe(true);
	expect(await card.getAttribute("aria-pressed")).toBe("true");
});

test("facet bars preserve the ratio and expose selected state", async () => {
	await page.goto(`${server.origin}/workspace/gaiaHomeApp?mode=globe`);
	await showLayers();
	await page.getByRole("button", { name: "Filters", exact: true }).click();
	const group = page.locator(".gx-fp-group").first();
	await group.locator(".gx-fp-row").first().waitFor();
	const rows = await group.locator(".gx-fp-row").evaluateAll((els) => els.map((el) => ({
		count: Number(el.querySelector(".gx-fp-count")!.textContent!.replaceAll(",", "")),
		width: Number.parseFloat((el.querySelector(".gx-fp-track span") as HTMLElement).style.width),
	})));
	const max = Math.max(...rows.map((r) => r.count));
	for (const row of rows) expect(row.width).toBeCloseTo((row.count / max) * 100, 3);
	const facet = group.locator(".gx-fp-row").first();
	expect(await facet.getAttribute("aria-pressed")).toBe("false");
	await facet.click();
	expect(await facet.getAttribute("aria-pressed")).toBe("true");
	await facet.click();
	expect(await facet.getAttribute("aria-pressed")).toBe("false");
}, 480_000);

test("facet search announces expansion and empty results", async () => {
	await page.goto(`${server.origin}/workspace/gaiaHomeApp?mode=globe`);
	await showLayers();
	await page.getByRole("button", { name: "Filters", exact: true }).click();
	const group = page.locator(".gx-fp-group").first();
	const toggle = group.locator(".gx-fp-group-head").getByRole("button", { name: /^Search / });
	expect(await toggle.getAttribute("aria-expanded")).toBe("false");
	await toggle.click();
	expect(await toggle.getAttribute("aria-expanded")).toBe("true");
	await group.getByRole("textbox", { name: /^Find / }).fill("zzzz-no-match");
	await group.getByRole("status").getByText("No matching values").waitFor();
	await group.getByRole("textbox", { name: /^Find / }).fill("");
	expect(await group.getByRole("status").count()).toBe(0);
}, 480_000);

test("Board stage chips expose their filter state", async () => {
	await page.goto(`${server.origin}/workspace/gaiaHomeApp?mode=globe`);
	await page.getByRole("button", { name: "Board", exact: true }).click();
	const board = page.getByRole("complementary", { name: "Board" });
	const all = board.locator(".gx-bp-stage");
	const triage = board.locator(".gx-bp-chips").getByRole("button", { name: "Triage", exact: true });
	expect(await all.getAttribute("aria-pressed")).toBe("true");
	expect(await triage.getAttribute("aria-pressed")).toBe("false");
	await triage.click();
	expect(await all.getAttribute("aria-pressed")).toBe("false");
	expect(await triage.getAttribute("aria-pressed")).toBe("true");
	await triage.click();
	expect(await all.getAttribute("aria-pressed")).toBe("true");
});

test("Home artifact rows retain full names and handle invalid dates", async () => {
	const name = "Long saved artifact ".repeat(40);
	await page.route("**/gotham/api/v1/*", async (route) => {
		const kind = route.request().url().split("/").pop();
		await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: kind === "decks" ? [{ id: "fixture-deck", title: name, createdBy: "Fixture user", updatedAt: "invalid", createdAt: "2026-01-01T00:00:00Z" }] : [] }) });
	});
	await page.goto(`${server.origin}/workspace/gaiaHomeApp?home=1`);
	const row = page.getByRole("region", { name: "Artifacts" }).locator("button.gx-gh-row").first();
	await row.waitFor();
	expect(await row.locator(".gx-gh-name span").getAttribute("title")).toBe(name);
	expect(await row.getByText("Unknown", { exact: true }).count()).toBe(1);
	await page.unroute("**/gotham/api/v1/*");
});

test("Home artifact rows resolve creator names from the people directory", async () => {
	await page.route("**/gotham/api/v1/*", async (route) => {
		const kind = route.request().url().split("/").pop();
		await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: kind === "maps" ? [{ id: "creator-fixture", title: "Map by a teammate", createdBy: "person-42", updatedAt: "2026-01-01T00:00:00Z", createdAt: "2026-01-01T00:00:00Z" }] : [] }) });
	});
	await page.route("**/gotham/api/users/resolve", async (route) => {
		await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: { "person-42": { id: "person-42", username: "maria", displayName: "Maria Chen", email: "maria@example.test", initials: "MC" } } }) });
	});
	await page.goto(`${server.origin}/workspace/gaiaHomeApp?home=1`);
	await page.getByRole("region", { name: "Artifacts" }).getByText("Maria Chen", { exact: true }).waitFor();
	expect(await page.getByRole("region", { name: "Artifacts" }).getByText("person-42", { exact: true }).count()).toBe(0);
	await page.unroute("**/gotham/api/v1/*");
	await page.unroute("**/gotham/api/users/resolve");
});

test("Data sources keeps long type identifiers within their rows", async () => {
	await page.goto(`${server.origin}/workspace/gaiaHomeApp`);
	await page.getByRole("tab", { name: "Data sources" }).click();
	const row = page.locator(".gx-tree-row").filter({ has: page.locator(".gx-faint") }).first();
	await row.waitFor();
	const meta = row.locator(".gx-faint");
	expect(await meta.getAttribute("title")).toBe(await meta.innerText());
	const longName = "LongObjectType".repeat(50);
	await meta.evaluate((element, text) => { element.textContent = text; element.title = text; }, longName);
	const dimensions = await row.evaluate((element) => ({ width: element.clientWidth, scroll: element.scrollWidth }));
	expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width);
	expect(await meta.innerText()).toBe(longName);
	expect(await meta.getAttribute("title")).toBe(longName);
	expect(await row.locator(".gx-tree-label").getAttribute("title")).toBe(await row.locator(".gx-tree-label").innerText());
	expect(await meta.evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
});

test("compact result and object-list rows retain full labels", async () => {
	await page.goto(`${server.origin}/workspace/gaiaHomeApp`);
	await showLayers();
	await page.getByRole("navigation", { name: "Map panels" }).getByRole("button", { name: "Object list" }).click();
	const row = page.getByRole("complementary", { name: "Object list" }).locator(".gx-sel-linkrow").first();
	expect(await row.getAttribute("title")).toBe((await row.innerText()).trim());
	const fullLabel = "Long object result ".repeat(30);
	await row.evaluate((element, text) => { element.textContent = text; element.title = text; }, fullLabel);
	const dimensions = await row.evaluate((element) => ({ width: element.clientWidth, scroll: element.scrollWidth }));
	expect(dimensions.scroll).toBeGreaterThan(dimensions.width);
	expect(await row.getAttribute("title")).toBe(fullLabel);
}, 480_000);

test("Search Results selection uses the adjacent Blueprint checkbox convention", async () => {
	await page.goto(`${server.origin}/workspace/gaiaHomeApp`);
	await page.getByRole("button", { name: "Search for objects" }).click();
	await page.getByRole("combobox", { name: "Search object type" }).selectOption({ index: 1 });
	await page.getByRole("button", { name: "Search", exact: true }).click();
	const results = page.getByRole("complementary", { name: "Search Results" });
	const checkbox = results.getByRole("checkbox", { name: /^Select / }).first();
	await checkbox.waitFor();
	const row = checkbox.locator("xpath=ancestor::label[1]");
	expect(await row.evaluate((element) => element.classList.contains("bp6-control"))).toBe(true);
	expect(await checkbox.isChecked()).toBe(false);
	await row.click();
	expect(await checkbox.isChecked()).toBe(true);
	expect(await row.locator("span[title]").getAttribute("title")).toBe((await row.innerText()).trim());
	expect(await row.evaluate((element) => getComputedStyle(element).marginBottom)).toBe("0px");
	await checkbox.focus();
	await checkbox.press("Space");
	expect(await checkbox.isChecked()).toBe(false);
});

test("layer counts are visually secondary while visibility remains usable", async () => {
	await page.goto(`${server.origin}/workspace/gaiaHomeApp`);
	await showLayers();
	const row = page.getByRole("button", { name: "Expand Airport", exact: true }).locator("..");
	const label = row.locator(".gx-tree-label");
	const count = label.locator(".gx-faint");
	expect(await label.innerText()).toMatch(/^Airports \(\d+\)$/);
	expect(await count.innerText()).toMatch(/^\(\d+\)$/);
	const colors = await label.evaluate((el) => ({ label: getComputedStyle(el).color, count: getComputedStyle(el.querySelector(".gx-faint")!).color }));
	expect(colors.count).not.toBe(colors.label);
	const visibility = row.getByRole("button", { name: "Hide Airport" });
	await visibility.click();
	expect(await row.getByRole("button", { name: "Show Airport" }).count()).toBe(1);
}, 480_000);
