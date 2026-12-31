import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Browser } from "playwright-core";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_explorer_states", {
		FOSSANTIR_PRODUCT: "gotham",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "explorer-states-test-pass",
	});
	cookie = (await login(server.origin, "admin", "explorer-states-test-pass")).cookie;
	const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

const openPage = async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
	await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
	return page;
};

test("shows a loading state until object types arrive", async () => {
	const page = await openPage();
	try {
		await page.route("**/api/v2/ontologies/fossantir/objectTypes?*", async (route) => {
			await new Promise((done) => setTimeout(done, 1500));
			await route.continue();
		});
		await page.goto(`${server.origin}/workspace/objectExplorer`, { waitUntil: "commit" });
		const loading = page.locator(".gx-oe-loading");
		await loading.waitFor();
		expect(await loading.innerText()).toContain("Loading object types");
		expect(await loading.getAttribute("aria-busy")).toBe("true");
		expect(await page.locator(".gx-oe-empty").count()).toBe(0);
		await page.locator(".gx-oe-card").first().waitFor({ timeout: 20_000 });
		expect(await page.locator(".gx-oe-loading").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("object type load failure can be retried from home and an exploration", async () => {
	for (const path of ["", "?type=inv_people"]) {
		const page = await openPage();
		try {
			let attempts = 0;
			await page.route("**/api/v2/ontologies/fossantir/objectTypes?*", async (route) => {
				attempts++;
				if (attempts === 1) return route.fulfill({ status: 503, body: "unavailable" });
				await route.continue();
			});
			await page.goto(`${server.origin}/workspace/objectExplorer${path}`);
			await page.getByText("Could not load object types").waitFor();
			expect(await page.getByText("No object types yet").count()).toBe(0);
			await page.getByRole("button", { name: "Try again" }).click();
			await page.locator(path ? ".gx-table tbody tr" : ".gx-oe-card").first().waitFor({ timeout: 20_000 });
			expect(attempts).toBe(2);
			expect(await page.getByText("Could not load object types").count()).toBe(0);
		} finally {
			await page.close();
		}
	}
});

test("empty favorites explains how to add a type", async () => {
	const page = await openPage();
	try {
		await page.route("**/gotham/api/users/me/prefs", async (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { favorites: [] } });
			return route.fulfill({ json: route.request().postDataJSON() });
		});
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		await page.getByRole("menuitem", { name: /Favorites/ }).click();
		await page.getByText("No favorite object types").waitFor();
		expect(await page.getByText("Use the star on an object type to add it to favorites.").isVisible()).toBe(true);
		await page.getByRole("menuitem", { name: "All", exact: true }).click();
		await page.locator(".gx-oe-card").first().waitFor();
		await page.locator(".gx-oe-star").first().click();
		await page.getByRole("menuitem", { name: /Favorites/ }).click();
		expect(await page.locator(".gx-oe-card").count()).toBe(1);
		expect(await page.getByText("No favorite object types").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("failed favorite writes restore the star and can be retried", async () => {
	const page = await openPage();
	try {
		let writes = 0;
		await page.route("**/gotham/api/users/me/prefs", async (route) => {
			if (route.request().method() !== "PUT") return route.fulfill({ json: { favorites: [] } });
			writes++;
			if (writes === 1) return route.fulfill({ status: 503, body: "unavailable" });
			await route.fulfill({ json: route.request().postDataJSON() });
		});
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		const star = page.locator(".gx-oe-card").first().locator(".gx-oe-star");
		await star.waitFor();
		await star.click();
		await page.waitForFunction(() => document.querySelector(".gx-oe-star")?.getAttribute("aria-pressed") === "false");
		expect(await star.getAttribute("aria-pressed")).toBe("false");
		expect(await page.getByRole("alert").innerText()).toBe("Could not save favorites. Try again.");
		expect(await star.getAttribute("aria-disabled")).toBe("false");
		await star.click();
		await page.waitForFunction(() => document.querySelector(".gx-oe-star")?.getAttribute("aria-pressed") === "true");
		expect(writes).toBe(2);
		expect(await page.getByRole("alert").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("object type cards open from the keyboard and favorites announce their state", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		const card = page.locator(".gx-oe-card").first();
		await card.waitFor();
		const main = card.locator(".gx-oe-card-main");
		expect(await main.evaluate((el) => el.tagName)).toBe("BUTTON");
		const star = card.locator(".gx-oe-star");
		expect(await star.getAttribute("aria-pressed")).toBe("false");
		await star.focus();
		await page.waitForFunction(() => getComputedStyle(document.activeElement as Element).opacity === "1");
		await page.keyboard.press("Enter");
		await page.locator(".gx-oe-star.gx-on").first().waitFor();
		expect(await star.getAttribute("aria-pressed")).toBe("true");
		expect(await page.url()).not.toContain("type=");
		await star.hover();
		const tooltip = page.locator(".bp6-tooltip").filter({ hasText: /^Remove from favorites$/ }).last();
		await tooltip.waitFor();
		expect(await tooltip.isVisible()).toBe(true);
		await main.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => location.search.includes("type="));
	} finally {
		await page.close();
	}
});

test("search shows a searching state and an empty state with guidance", async () => {
	const page = await openPage();
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		await page.route("**/objects/*?pageSize=*", async (route) => {
			await held;
			await route.continue();
		});
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.fill("zzqqxx");
		await box.press("Enter");
		await page.getByText("Searching objects", { exact: true }).waitFor();
		expect(await page.locator(".gx-oe-loading[aria-busy=true]").isVisible()).toBe(true);
		release();
		const emptyObjects = page.locator(".gx-oe-empty").filter({ hasText: 'No objects match "zzqqxx"' });
		const emptyTypes = page.locator(".gx-oe-empty").filter({ hasText: 'No object types match "zzqqxx"' });
		await emptyObjects.waitFor();
		await emptyTypes.waitFor();
		expect(await emptyObjects.innerText()).toContain('No objects match "zzqqxx"');
		expect(await emptyTypes.innerText()).toContain("Search another term or widen the scope");
	} finally {
		release();
		await page.close();
	}
});

test("failed searches show an error and retry the submitted query without stale hits", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer?q=Norway`);
		await page.locator(".gx-oe-hit").first().waitFor();
		let failing = true;
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people?pageSize=*", async (route) => {
			if (failing) return route.fulfill({ status: 503, body: "unavailable" });
			await route.continue();
		});
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.fill("Czechia");
		await box.press("Enter");
		await page.getByText("Could not search objects", { exact: true }).waitFor({ timeout: 10_000 });
		expect(await page.locator(".gx-oe-hit").count()).toBe(0);
		expect(await page.getByText('No objects match "Czechia"', { exact: true }).count()).toBe(0);
		expect(await page.getByText("Searching objects", { exact: true }).count()).toBe(0);
		await box.fill("unsubmitted draft");
		await box.press("Escape");
		failing = false;
		await page.getByRole("button", { name: "Try again", exact: true }).click();
		await page.locator(".gx-oe-hit").first().waitFor();
		expect(await page.locator(".gx-oe-hit").first().innerText()).toContain("Czechia");
		expect(await page.getByText("Could not search objects", { exact: true }).count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("q")).toBe("Czechia");
	} finally {
		await page.close();
	}
});

test("search suggestions list a search row first, then matching types and properties", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.click();
		await box.pressSequentially("peo");
		const options = page.getByRole("option");
		await options.first().waitFor();
		const texts = await options.allInnerTexts();
		expect(texts[0]).toBe("Search for peo");
		expect(texts.some((t) => t.startsWith("Inv people"))).toBe(true);
		expect(await box.getAttribute("aria-expanded")).toBe("true");
		expect(await box.getAttribute("aria-activedescendant")).toBe(await options.nth(0).getAttribute("id"));
		expect(await page.locator("[role=option][aria-selected=true]").innerText()).toBe("Search for peo");
		await box.press("ArrowDown");
		expect(await page.locator("[role=option][aria-selected=true]").innerText()).toContain("Object type");
		expect(await box.getAttribute("aria-activedescendant")).toBe("gx-oe-suggest-1");
		await box.press("Escape");
		expect(await options.count()).toBe(0);
		expect(await box.getAttribute("aria-activedescendant")).toBeNull();
		await box.press("End");
		await box.pressSequentially("p");
		await options.first().waitFor();
		await box.press("Enter");
		await page.waitForFunction(() => location.search === "?q=peop");
		expect(await options.count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("suggestions stay reachable by keyboard at short heights", async () => {
	const page = await openPage();
	try {
		await page.setViewportSize({ width: 480, height: 360 });
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.fill("name");
		const options = page.getByRole("option");
		await options.first().waitFor();
		const count = await options.count();
		expect(count).toBeGreaterThan(3);
		const searchPosition = (await box.boundingBox())?.y;
		for (let i = 1; i < count; i++) await box.press("ArrowDown");
		expect((await box.boundingBox())?.y).toBe(searchPosition);
		const active = options.nth(count - 1);
		expect(await active.getAttribute("aria-selected")).toBe("true");
		const bounds = await active.boundingBox();
		expect(bounds?.y).toBeGreaterThanOrEqual(0);
		expect((bounds?.y ?? 360) + (bounds?.height ?? 0)).toBeLessThanOrEqual(360);
	} finally {
		await page.close();
	}
});

test("search suggestions respect the selected object type group", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		await page.getByRole("button", { name: "Search scope" }).click();
		await page.locator(".bp6-popover").getByRole("menuitem", { name: /Geospatial/ }).click();
		await page.locator(".gx-oe-scope-menu").waitFor({ state: "detached" });
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.fill("inv people");
		await page.getByRole("option").first().waitFor();
		expect(await page.getByRole("option", { name: /Inv people/ }).count()).toBe(0);
		await page.getByRole("button", { name: "Search scope" }).click();
		await page.locator(".bp6-popover").getByRole("menuitem", { name: "All", exact: true }).click();
		await box.focus();
		expect(await page.getByRole("option", { name: /Inv people.*Object type/ }).count()).toBe(1);
	} finally {
		await page.close();
	}
});

test("clearing a type-filtered search returns to the unfiltered home", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.fill("Norway");
		await box.press("Enter");
		await page.getByRole("menuitem", { name: /Inv people/ }).click();
		await page.setViewportSize({ width: 480, height: 653 });
		await page.getByRole("button", { name: "Clear" }).click();
		await page.getByText("Explore your data").waitFor();
		expect(await page.getByRole("menuitem", { name: "All", exact: true }).getAttribute("class")).toContain("bp6-active");
		await page.locator(".gx-oe-card").nth(1).waitFor();
		expect(await page.locator(".gx-oe-card").count()).toBeGreaterThan(1);
	} finally {
		await page.close();
	}
});

test("previewing an object type shows its properties and links without leaving home", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		const group = page.locator(".gx-oe-group", { hasText: "Investigations" }).last();
		const card = group.locator(".gx-oe-card", { hasText: "Inv organizations" });
		await card.waitFor();
		await card.hover();
		const previewButton = card.getByRole("button", { name: "Preview object type" });
		await previewButton.click();
		const preview = page.getByRole("dialog", { name: "Inv organizations preview" });
		await preview.waitFor();
		await preview.getByText("Members").waitFor();
		const text = await preview.innerText();
		expect(text).toContain("Org id");
		expect(text).toContain("Inv people");
		expect(page.url()).not.toContain("type=");
		await preview.getByRole("button", { name: "Start exploration" }).waitFor();
		await page.keyboard.press("Escape");
		await preview.waitFor({ state: "hidden", timeout: 15_000 });
		await card.hover();
		await previewButton.click();
		await preview.getByRole("button", { name: "Start exploration" }).click();
		await page.waitForFunction(() => location.search === "?type=inv_organizations");
	} finally {
		await page.close();
	}
});

test("exploration rows show a selected state and the back control has a tooltip", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		const row = page.locator(".gx-table tbody tr").first();
		await row.waitFor();
		expect(await row.getAttribute("aria-selected")).toBe("false");
		await row.focus();
		await page.keyboard.press(" ");
		await page.waitForFunction(() => document.querySelector(".gx-table tbody tr")?.getAttribute("aria-selected") === "true");
		expect(await row.getAttribute("class")).toContain("gx-selected");
		expect(await row.locator("td").first().evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(45, 114, 210, 0.25)");
		expect(page.url()).toContain("type=inv_people");
		await page.keyboard.press(" ");
		await page.waitForFunction(() => document.querySelector(".gx-table tbody tr")?.getAttribute("aria-selected") === "false");
		const back = page.getByRole("button", { name: "Back to Explorer home", exact: true });
		await back.hover();
		await page.locator(".bp6-tooltip").waitFor();
		expect(await page.locator(".bp6-tooltip").innerText()).toBe("Back to Explorer home");
	} finally {
		await page.close();
	}
});

test("exploration reports a failed object load and retries it", async () => {
	const page = await openPage();
	try {
		let attempts = 0;
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people?pageSize=1000", async (route) => {
			attempts++;
			if (attempts === 1) return route.fulfill({ status: 503, body: "unavailable" });
			await route.continue();
		});
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.getByText("Could not load objects").waitFor();
		expect(await page.getByText("No matching objects").count()).toBe(0);
		await page.getByRole("button", { name: "Try again" }).click();
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(attempts).toBe(2);
		expect(await page.getByText("Could not load objects").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("exploration names what it is loading and what an empty filter produced", async () => {
	const page = await openPage();
	try {
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people?pageSize=1000", async (route) => {
			await new Promise((done) => setTimeout(done, 1500));
			await route.continue();
		});
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`, { waitUntil: "commit" });
		const loading = page.locator(".gx-results .gx-oe-loading");
		await loading.waitFor();
		expect(await loading.innerText()).toContain("Loading objects");
		await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 20_000 });
		await page.getByRole("textbox", { name: "Search properties", exact: true }).fill("zzqqxx");
		await page.getByText("No matching objects").waitFor();
		expect(await page.locator(".bp6-non-ideal-state").innerText()).toContain("Clear a filter or change the search");
		expect(await page.locator(".gx-table").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("disabled send actions explain themselves until rows are selected", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const add = page.getByRole("button", { name: "Add to map" });
		expect(await add.isDisabled()).toBe(true);
		await page.locator(".gx-tip-target", { has: add }).hover();
		await page.locator(".bp6-tooltip").waitFor();
		expect(await page.locator(".bp6-tooltip").innerText()).toBe("Select objects in the results first");
		await page.mouse.move(0, 0);
		await page.locator(".gx-table tbody tr .bp6-control-indicator").first().click();
		expect(await add.isDisabled()).toBe(false);
		await page.locator(".gx-tip-target", { has: add }).hover();
		await page.waitForTimeout(700);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("a picked facet value stays listed, selected, and can be unpicked", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.locator(".gx-property-filters:not([open]) > summary").click();
		const first = page.locator(".gx-hist-row").first();
		const value = await first.locator(".gx-hist-label").innerText();
		await first.click();
		const style = () =>
			page.evaluate((v) => {
				const row = [...document.querySelectorAll(".gx-hist-row.gx-active")].find((el) => el.textContent?.includes(v));
				if (!row) return "";
				const s = getComputedStyle(row);
				return `${s.backgroundColor}|${s.color}`;
			}, value);
		await page.waitForFunction(
			(v) => [...document.querySelectorAll(".gx-hist-row.gx-active")].some((el) => el.textContent?.includes(v)),
			value,
		);
		await page.waitForFunction(() => {
			const row = document.querySelector(".gx-hist-row.gx-active");
			return !!row && getComputedStyle(row).backgroundColor === "rgb(39, 57, 81)";
		});
		expect(await style()).toBe("rgb(39, 57, 81)|rgb(138, 188, 255)");
		expect(await page.locator(".gx-hist-row.gx-active").first().evaluate((el) => getComputedStyle(el).boxShadow)).toContain("rgb(66, 91, 126)");
		await page.locator(".gx-hist-row.gx-active").first().click();
		await page.waitForFunction(() => !location.search.includes("path=") && document.querySelectorAll(".gx-hist-row").length > 1);
		expect(await page.locator(".gx-hist-row.gx-active").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("returning to a previous query waits for its new results", async () => {
	const page = await openPage();
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer?q=Norway`);
		await page.locator(".gx-oe-hit").first().waitFor();
		await page.route("**/api/v2/ontologies/fossantir/objects/*?pageSize=*", async (route) => {
			await held;
			await route.continue();
		});
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.fill("zzqqxx");
		await box.press("Enter");
		await page.getByText("Searching objects", { exact: true }).waitFor();
		await box.fill("Norway");
		await box.press("Enter");
		expect(await page.getByText("Searching objects", { exact: true }).isVisible()).toBe(true);
		expect(await page.locator(".gx-oe-hit").count()).toBe(0);
		release();
		await page.locator(".gx-oe-hit").first().waitFor({ timeout: 15_000 });
	} finally {
		release();
		await page.close();
	}
});

test("a new search never shows the previous results or a premature empty message", async () => {
	const page = await openPage();
	try {
		await page.goto(`${server.origin}/workspace/objectExplorer?q=Norway`);
		await page.locator(".gx-oe-hit").first().waitFor();
		await page.route("**/api/v2/ontologies/fossantir/objects/*?pageSize=*", async (route) => {
			await new Promise((done) => setTimeout(done, 1200));
			await route.continue();
		});
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.fill("zzqqxx");
		await box.press("Enter");
		await page.locator(".gx-oe-loading", { hasText: "Searching objects" }).waitFor();
		expect(await page.locator(".gx-oe-hit").count()).toBe(0);
		expect(await page.getByText('No objects match "zzqqxx"').count()).toBe(0);
		await page.getByText('No objects match "zzqqxx"').waitFor({ timeout: 15_000 });
		expect(await page.locator(".gx-oe-loading").count()).toBe(0);
	} finally {
		await page.close();
	}
});
