import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";
import { assets, browser, catalog, open, root, shell, start, stop, worker } from "./satellites-app";

beforeAll(() => start(chromium), 240_000);

afterAll(stop);

test("wheel zoom refreshes an area-scoped live layer's bounds", async () => {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	const queries: string[] = [];
	await context.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname;
		if (path === "/workspace/satellites") return route.fulfill({ contentType: "text/html", body: shell });
		if (path === "/core.css") return route.fulfill({ path: join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		if (path === "/gotham/assets/satellites-worker.js") return route.fulfill({ contentType: "text/javascript", body: worker });
		if (path === "/gotham/api/satellites") return route.fulfill({ json: catalog });
		if (path === "/gotham/api/live/sources") return route.fulfill({ json: { data: [{ id: "planes", name: "Planes nearby", kind: "adsb", refreshSeconds: 10, color: "#72CA9B", icon: "airplane", builtin: false, area: true }] } });
		if (path === "/gotham/api/live/sources/planes/data") {
			queries.push(url.search);
			return route.fulfill({ json: { id: "planes", kind: "adsb", fetchedAt: new Date().toISOString(), features: [] } });
		}
		if (url.href.startsWith("https://server.arcgisonline.com")) return route.abort();
		const asset = assets.outputs.find((o) => o.path.endsWith(path.replace("app.", "main.")));
		if (asset) return route.fulfill({ contentType: asset.type, body: await asset.text() });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://localhost/workspace/satellites");
	await page.waitForTimeout(3000);
	try {
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		const layers = page.locator('aside[aria-label="Layers"]');
		await layers.getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: "Planes nearby" }).click();
		await page.keyboard.press("Escape");
		const before = "?lat=20.00&lon=-30.00&km=1500";
		for (let waited = 0; queries.length === 0 && waited < 60_000; waited += 100) await page.waitForTimeout(100);
		expect(queries[0]).toBe(before);
		await page.locator(".gx-sat-canvas").hover();
		const after = "?lat=20.00&lon=-30.00&km=1293";
		const refreshed = page.waitForRequest((request) => {
			const url = new URL(request.url());
			return url.pathname === "/gotham/api/live/sources/planes/data" && url.search !== before;
		});
		await page.mouse.wheel(0, -1200);
		expect(new URL((await refreshed).url()).search).toBe(after);
	} finally {
		await context.close();
	}
}, 240_000);

test("plan imaging passes from the planner and reach one from the timeline", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator("aside[aria-label=\"Pass planner\"]");
		await planner.waitFor();
		for (const name of ["Latitude", "Longitude", "Area radius (km)", "Window (hours)", "Minimum elevation (°)"]) {
			expect(await planner.getByRole("spinbutton", { name, exact: true }).count()).toBe(1);
		}
		const sensors = planner.getByRole("group", { name: "Sensor types required" });
		await sensors.getByRole("button", { name: "EO", exact: true }).focus();
		await page.keyboard.press("Tab");
		expect(await planner.getByRole("spinbutton", { name: "Window (hours)", exact: true }).evaluate((input) => input === document.activeElement)).toBe(true);
		await sensors.getByRole("button", { name: "SAR" }).click();
		expect(await sensors.getByRole("button", { name: "SAR" }).getAttribute("aria-pressed")).toBe("true");
		await sensors.getByRole("button", { name: "SAR" }).click();
		expect(await sensors.getByRole("button", { name: "SAR" }).getAttribute("aria-pressed")).toBe("false");
		expect(await page.getByRole("button", { name: "Find imaging passes" }).isDisabled()).toBe(true);
		await planner.locator("input").first().fill("45");
		await planner.locator("input").nth(1).fill("9");
		await planner.locator("input").nth(3).fill("48");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		const head = page.locator(".gx-sat-passes-head");
		await head.waitFor({ timeout: 30000 });
		expect(await head.textContent()).toContain("Next collection windows");
		const rows = page.locator(".gx-sat-pass");
		await rows.first().waitFor({ timeout: 30000 });
		const before = await page.locator(".gx-sat-tl-time").textContent();
		await rows.first().click();
		await page.locator(".gx-sat-card h2").waitFor();
		const afterRow = await page.locator(".gx-sat-tl-time").textContent();
		expect(afterRow).not.toBe(before);
		expect(await page.getByRole("button", { name: "Play" }).count()).toBe(1);
		const bars = page.locator(".gx-sat-tl-pass");
		expect(await bars.count()).toBeGreaterThan(0);
		expect(await bars.first().getAttribute("aria-label")).toContain("Collection window for");
		await page.locator(".gx-sat-tl-window").click();
		await page.getByRole("button", { name: "Change timeline window" }).filter({ hasText: "24h" }).waitFor();
		const picked = await page.locator(".gx-sat-card h2").textContent();
		await page.getByRole("button", { name: "Pause" }).or(page.getByRole("button", { name: "Play" })).first().waitFor();
		const selectedBar = page.locator(".gx-sat-tl-pass.gx-on").first();
		await selectedBar.waitFor();
		await selectedBar.click();
		expect(await page.locator(".gx-sat-card h2").textContent()).toBe(picked);
		const close = page.locator(".gx-sat-card").getByRole("button", { name: "Close" });
		await close.click();
		const bar = page.locator(".gx-sat-tl-pass").first();
		await bar.press("Space");
		await page.locator(".gx-sat-card h2").waitFor({ timeout: 2500 });
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
});

test("filter the planner to one sensor type and keep only its satellites", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator("aside[aria-label=\"Pass planner\"]");
		await planner.locator("input").first().fill("45");
		await planner.locator("input").nth(1).fill("9");
		await planner.locator("input").nth(2).fill("2000");
		await planner.locator("input").nth(3).fill("48");
		await planner.getByRole("group", { name: "Sensor types required" }).getByRole("button", { name: "SAR" }).click();
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		const rows = page.locator(".gx-sat-pass");
		await rows.first().waitFor({ timeout: 30000 });
		const names = await page.locator(".gx-sat-pass-name").allTextContents();
		expect(names.length).toBeGreaterThan(0);
		expect([...new Set(names)]).toEqual(["SENTINEL-1"]);
	} finally {
		await page.context().close();
	}
});

test("keyboard shortcuts step, pause and release the simulation clock", async () => {
	const page = await open();
	try {
		const body = page.locator("body");
		const time = page.locator(".gx-sat-tl-time");
		await page.getByRole("button", { name: "Pause" }).waitFor();
		await body.press(" ");
		await page.getByRole("button", { name: "Play" }).waitFor();
		const stopped = await time.textContent();
		await page.waitForTimeout(400);
		expect(await time.textContent()).toBe(stopped);
		await body.press("ArrowRight");
		const forward = await time.textContent();
		expect(forward).not.toBe(stopped);
		await body.press("ArrowLeft");
		expect(await time.textContent()).toBe(stopped);
		await body.press("ArrowUp");
		await body.press("ArrowUp");
		expect(await page.getByRole("button", { name: "Change speed" }).textContent()).toBe("60x");
		await body.press("ArrowDown");
		expect(await page.getByRole("button", { name: "Change speed" }).textContent()).toBe("10x");
		await body.press("l");
		await page.getByRole("button", { name: "Pause" }).waitFor();
		expect(await page.getByRole("button", { name: "Change speed" }).textContent()).toBe("1x");
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).click();
		const name = page.getByRole("dialog").locator("input").first();
		await name.fill("Imaging windows");
		await name.press("ArrowLeft");
		expect(await name.inputValue()).toBe("Imaging windows");
		expect(await page.getByRole("dialog").isVisible()).toBe(true);
	} finally {
		await page.context().close();
	}
});

test("composing keys do not operate the simulation clock", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		const ruler = page.getByRole("slider", { name: "Simulation time" });
		const initial = Number(await ruler.getAttribute("aria-valuenow"));
		const compose = (target: EventTarget) => {
			for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
				target.dispatchEvent(new KeyboardEvent("keydown", { ...init, key: "ArrowRight", bubbles: true, cancelable: true }));
			}
		};
		await page.locator("body").evaluate(compose);
		await ruler.evaluate(compose);
		expect(Number(await ruler.getAttribute("aria-valuenow"))).toBe(initial);
		await ruler.press("ArrowRight");
		expect(Number(await ruler.getAttribute("aria-valuenow"))).toBe(initial + 60_000);
	} finally {
		await page.context().close();
	}
});

test("timeline ignores right-click and modified keyboard commands", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		const ruler = page.getByRole("slider", { name: "Simulation time" });
		const before = await ruler.getAttribute("aria-valuenow");
		expect(Number(await ruler.getAttribute("aria-valuemin"))).toBeLessThan(Number(before));
		expect(Number(await ruler.getAttribute("aria-valuemax"))).toBeGreaterThan(Number(before));
		expect(await ruler.getAttribute("aria-valuetext")).toBe(`${new Date(Number(before)).toISOString().slice(0, 19)}Z`);
		await ruler.click({ button: "right", position: { x: 10, y: 10 } });
		expect(await ruler.getAttribute("aria-valuenow")).toBe(before);
		await ruler.press("Control+ArrowRight");
		expect(await ruler.getAttribute("aria-valuenow")).toBe(before);
		await ruler.press("Alt+ArrowUp");
		expect(await page.getByRole("button", { name: "Change speed" }).textContent()).toBe("1x");
		await ruler.press("ArrowRight");
		expect(Number(await ruler.getAttribute("aria-valuenow"))).toBe(Number(before) + 60_000);
	} finally {
		await page.context().close();
	}
});

test("space activates a focused button without also toggling the clock", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pause" }).click();
		await page.getByRole("button", { name: "Play" }).waitFor();
		const planner = page.getByRole("button", { name: "Pass planner" });
		await planner.focus();
		await planner.press("Space");
		await page.locator('aside[aria-label="Pass planner"]').waitFor();
		expect(await page.getByRole("button", { name: "Play" }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
});

test("select a satellite, center on it, follow it and stop from the detail card", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sat-canvas").click({ button: "right", position: { x: 600, y: 360 } });
		const menu = page.locator(".gx-sat-menu");
		await menu.waitFor();
		const show = menu.getByRole("menuitem", { name: /Show / });
		if ((await show.count()) === 0) {
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
			await page.getByRole("button", { name: "Pass planner" }).click();
			const planner = page.locator('aside[aria-label="Pass planner"]');
			await planner.locator("input").first().fill("45");
			await planner.locator("input").nth(1).fill("9");
			await planner.locator("input").nth(3).fill("48");
			await page.getByRole("button", { name: "Find imaging passes" }).click();
			await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
			await page.locator(".gx-sat-pass").first().click();
		} else {
			await show.first().click();
		}
		const card = page.locator(".gx-sat-card");
		await card.waitFor();
		await card.getByRole("button", { name: "Center on globe" }).click();
		const followBtn = card.getByRole("button", { name: "Follow" });
		await followBtn.click();
		await card.getByRole("button", { name: "Stop following" }).waitFor();
		await card.getByRole("button", { name: "Stop following" }).click();
		await card.getByRole("button", { name: "Follow" }).waitFor();
		await card.getByRole("button", { name: "Follow" }).click();
		await card.getByRole("button", { name: "Stop following" }).waitFor();
		await page.locator(".gx-sat-canvas").dblclick({ position: { x: 250, y: 420 } });
		await page.waitForFunction(() => !document.querySelector(".gx-sat-card"), undefined, { timeout: 10000 });
	} finally {
		await page.context().close();
	}
});

test("right-click on the globe plans passes over the clicked point", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sat-canvas").click({ button: "right", position: { x: 600, y: 360 } });
		const menu = page.locator(".gx-sat-menu");
		await menu.waitFor();
		await menu.getByRole("menuitem", { name: "Set as planner point" }).click();
		await menu.waitFor({ state: "hidden" });
		const planner = page.locator("aside[aria-label=\"Pass planner\"]");
		await planner.waitFor();
		const lat = Number(await planner.locator("input").first().inputValue());
		const lon = Number(await planner.locator("input").nth(1).inputValue());
		expect(Math.abs(lat)).toBeLessThanOrEqual(90);
		expect(Math.abs(lon)).toBeLessThanOrEqual(180);
		expect(Number.isNaN(lat)).toBe(false);
		await page.locator(".gx-sat-canvas").click({ button: "right", position: { x: 600, y: 360 } });
		await menu.waitFor();
		await menu.getByRole("menuitem", { name: "Plan passes over this point" }).click();
		const head = page.locator(".gx-sat-passes-head");
		await head.waitFor({ timeout: 30000 });
		expect(await head.textContent()).toMatch(/Next collection windows|No collection windows/);
		await page.locator(".gx-sat-canvas").click({ button: "right", position: { x: 600, y: 360 } });
		await menu.waitFor();
		await menu.getByRole("menuitem", { name: "Pause simulation" }).click();
		await page.getByRole("button", { name: "Play" }).waitFor();
	} finally {
		await page.context().close();
	}
});

test("opening the globe menu does not commit a point while picking", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		await page.getByRole("button", { name: "Pick a point on the globe" }).click();
		await page.locator(".gx-sat-canvas").click({ button: "right", position: { x: 400, y: 300 } });
		await page.locator(".gx-sat-menu").waitFor();
		expect(await page.getByRole("button", { name: "Click a point on the globe" }).count()).toBe(1);
		const planner = page.locator('aside[aria-label="Pass planner"]');
		expect(await planner.locator("input").first().inputValue()).toBe("");
		expect(await planner.locator("input").nth(1).inputValue()).toBe("");
		await page.keyboard.press("Escape");
		await page.locator(".gx-sat-menu").waitFor({ state: "hidden" });
	} finally {
		await page.context().close();
	}
});

test("secondary pointers cannot cancel a primary globe point pick", async () => {
	const page = await open(undefined, true);
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		await page.getByRole("button", { name: "Pick a point on the globe" }).click();
		const canvas = page.locator(".gx-sat-canvas");
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Globe canvas is not visible");
		const primary = { id: 1, x: box.x + box.width / 2, y: box.y + box.height / 2 };
		const secondary = { id: 2, x: primary.x + 30, y: primary.y + 30 };
		const session = await page.context().newCDPSession(page);
		await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [primary] });
		await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [primary, secondary] });
		await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [primary, { ...secondary, x: secondary.x + 30 }] });
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await page.getByRole("button", { name: "Pick another point" }).waitFor({ timeout: 3000 });
		const planner = page.locator('aside[aria-label="Pass planner"]');
		expect(await planner.locator("input").first().inputValue()).toMatch(/^-?\d/);
		expect(await planner.locator("input").nth(1).inputValue()).toMatch(/^-?\d/);
	} finally {
		await page.context().close();
	}
});

test("typing a valid planner radius retains the complete value", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const radius = page.getByRole("spinbutton", { name: "Area radius (km)" });
		await radius.focus();
		await radius.press("ControlOrMeta+A");
		await radius.pressSequentially("25");
		expect(await radius.inputValue()).toBe("25");
		await radius.blur();
		expect(await radius.inputValue()).toBe("25");
		await radius.fill("9999");
		expect(await radius.inputValue()).toBe("3000");
		await radius.fill("2");
		expect(await radius.inputValue()).toBe("2");
		await radius.blur();
		expect(await radius.inputValue()).toBe("10");
		await radius.fill("");
		await radius.blur();
		expect(await radius.inputValue()).toBe("500");
	} finally {
		await page.context().close();
	}
}, 240_000);

test("clearing the window and elevation fields lets a new value be typed", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		for (const [name, first, typed] of [["Window (hours)", "24", "6"], ["Minimum elevation (°)", "40", "5"]]) {
			const input = page.getByRole("spinbutton", { name });
			await input.fill(first);
			await input.press("ControlOrMeta+A");
			await input.press("Delete");
			await input.pressSequentially(typed);
			expect(await input.inputValue()).toBe(typed);
			await input.blur();
			expect(await input.inputValue()).toBe(typed);
		}
	} finally {
		await page.context().close();
	}
}, 240_000);

test("retyping the live source refresh interval keeps the typed digits", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		await page.locator('aside[aria-label="Layers"]').getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("menuitem", { name: "Add a custom source…" }).click();
		const dialog = page.getByRole("dialog", { name: "Add a live source" });
		await dialog.waitFor();
		const refresh = dialog.getByRole("spinbutton", { name: "Refresh every (seconds)" });
		await refresh.press("ControlOrMeta+A");
		await refresh.press("Delete");
		await refresh.pressSequentially("30");
		expect(await refresh.inputValue()).toBe("30");
		await refresh.blur();
		expect(await refresh.inputValue()).toBe("30");
		await refresh.fill("5");
		await refresh.blur();
		expect(await refresh.inputValue()).toBe("10");
	} finally {
		await page.context().close();
	}
}, 240_000);
