import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { open, start, stop } from "./satellites-app";

beforeAll(() => start(chromium), 240_000);

afterAll(stop);

test("an open add layer menu keeps keyboard commands from reaching the simulation clock", async () => {
	const page = await open();
	try {
		const speed = page.getByRole("button", { name: "Change speed" });
		await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		await page.locator('aside[aria-label="Layers"]').getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("menuitem", { name: "Add a custom source…" }).waitFor();
		await page.keyboard.press("ArrowUp");
		expect(await speed.textContent()).toBe("1x");
		await page.keyboard.press(" ");
		expect(await page.getByRole("button", { name: "Pause", exact: true }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("changing planner parameters or catalog filters clears stale collection windows", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.locator("input").first().fill("45");
		await planner.locator("input").nth(1).fill("9");
		await planner.locator("input").nth(2).fill("2000");
		await planner.locator("input").nth(3).fill("48");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
		await page.locator(".gx-sat-pass").first().click();
		expect(await page.locator(".gx-sat-tl-pass").count()).toBeGreaterThan(0);
		await planner.locator("input").nth(2).fill("9999");
		expect(await planner.locator("input").nth(2).inputValue()).toBe("3000");
		await planner.locator("input").nth(3).fill("0");
		await planner.locator("input").nth(3).blur();
		expect(await planner.locator("input").nth(3).inputValue()).toBe("1");
		await planner.locator("input").nth(4).fill("95");
		expect(await planner.locator("input").nth(4).inputValue()).toBe("89");
		await planner.locator("input").nth(4).fill("10");
		await planner.locator("input").nth(3).fill("48");
		expect(await page.locator(".gx-sat-passes").count()).toBe(0);
		expect(await page.locator(".gx-sat-tl-pass").count()).toBe(0);
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
		await page.getByRole("button", { name: "Sensor capabilities" }).click();
		await page.locator(".gx-sat-row").filter({ hasText: "SAR" }).click();
		await page.getByRole("button", { name: "Pass planner" }).click();
		expect(await page.locator(".gx-sat-passes").count()).toBe(0);
		expect(await page.locator(".gx-sat-tl-pass").count()).toBe(0);
	} finally {
		await page.context().close();
	}
});

test("the detail card stays inside the globe stage on a small viewport", async () => {
	const page = await open({ width: 700, height: 460 });
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.locator("input").first().fill("45");
		await planner.locator("input").nth(1).fill("9");
		await planner.locator("input").nth(3).fill("48");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
		await page.locator(".gx-sat-pass").first().click();
		await page.locator(".gx-sat-card").waitFor();
		const fits = await page.evaluate(() => {
			const card = document.querySelector(".gx-sat-card")?.getBoundingClientRect();
			const stage = document.querySelector(".gx-sat-stage")?.getBoundingClientRect();
			const actions = document.querySelector(".gx-sat-card-actions");
			if (!card || !stage || !actions) return undefined;
			return { left: card.left >= stage.left - 1, bottom: card.bottom <= stage.bottom + 1, actionsOverflow: actions.scrollWidth - actions.clientWidth };
		});
		expect(fits).toEqual({ left: true, bottom: true, actionsOverflow: 0 });
	} finally {
		await page.context().close();
	}
});

test("closing or switching away from the planner cancels point picking", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		await page.getByRole("button", { name: "Pick a point on the globe" }).click();
		await page.locator('aside[aria-label="Pass planner"]').getByRole("button", { name: "Close panel" }).click();
		await page.locator(".gx-sat-canvas").click({ position: { x: 450, y: 300 } });
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		expect(await planner.locator("input").first().inputValue()).toBe("");
		expect(await planner.locator("input").nth(1).inputValue()).toBe("");
		expect(await planner.getByRole("button", { name: "Pick a point on the globe" }).count()).toBe(1);
		await planner.getByRole("button", { name: "Pick a point on the globe" }).click();
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		await page.getByRole("button", { name: "Pass planner" }).click();
		expect(await planner.getByRole("button", { name: "Pick a point on the globe" }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
});

test("saving and reopening preserves planner coordinates and selected sensors", async () => {
	const page = await open();
	let saved: Record<string, unknown> | undefined;
	const id = "ri.gotham-artifact.0-0.satellite-simulation.fixture";
	try {
		await page.route("**/gotham/api/v1/simulations", async (route) => {
			if (route.request().method() !== "POST") return route.fulfill({ json: { data: [] } });
			saved = route.request().postDataJSON() as Record<string, unknown>;
			return route.fulfill({ json: { ...saved, id } });
		});
		await page.route(`**/gotham/api/v1/simulations/${id}`, (route) => route.fulfill({ json: { ...saved, id } }));
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude" }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude" }).fill("9");
		await planner.getByRole("group", { name: "Sensor types required" }).getByRole("button", { name: "SAR" }).click();
		const windowButton = page.getByRole("button", { name: /Change timeline window/ });
		while (!/24h/.test((await windowButton.getAttribute("aria-label")) ?? "")) await windowButton.click();
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).click();
		await page.getByRole("dialog").getByRole("button", { name: "Save as file", exact: true }).click();
		await page.getByRole("dialog").waitFor({ state: "hidden" });
		expect(saved?.planner).toMatchObject({ lat: 45, lon: 9, sensors: ["SAR"] });
		await page.waitForURL((url) => url.searchParams.get("simulation") === id);
		const readback = page.waitForResponse((response) => response.url().endsWith(`/simulations/${id}`));
		await page.reload();
		await readback;
		await page.getByRole("button", { name: "Pass planner" }).click();
		await planner.getByRole("button", { name: "Pick another point" }).waitFor();
		expect(await planner.getByRole("spinbutton", { name: "Latitude" }).inputValue()).toBe("45");
		expect(await planner.getByRole("spinbutton", { name: "Longitude" }).inputValue()).toBe("9");
		expect(await planner.getByRole("button", { name: "SAR", pressed: true }).count()).toBe(1);
		expect((await windowButton.getAttribute("aria-label")) ?? "").toMatch(/24h/);
	} finally {
		await page.context().close();
	}
});

test("opening a saved simulation refreshes an area-scoped layer at its restored camera", async () => {
	const page = await open();
	const id = "ri.gotham-artifact.0-0.satellite-simulation.camera-area";
	const queries: string[] = [];
	try {
		await page.route("**/gotham/api/live/sources", (route) => route.fulfill({ json: { data: [{ id: "planes", name: "Civilian survey aircraft", kind: "adsb", refreshSeconds: 60, color: "#72CA9B", icon: "airplane", area: true }] } }));
		await page.route("**/gotham/api/live/sources/planes/data?*", (route) => {
			queries.push(new URL(route.request().url()).search);
			return route.fulfill({ json: { id: "planes", kind: "adsb", fetchedAt: new Date().toISOString(), features: [] } });
		});
		await page.route(`**/gotham/api/v1/simulations/${id}`, (route) => route.fulfill({ json: { id, title: "Coastal imaging", layers: ["planes"], camera: { lat: 45, lon: 369, dist: 2 } } }));
		await page.reload();
		await page.locator('aside[aria-label="Sensor capabilities"]').waitFor();
		const queried = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/sources/planes/data"));
		const loaded = page.waitForResponse((response) => response.url().endsWith(`/simulations/${id}`));
		await page.evaluate((value) => {
			history.pushState({}, "", `?simulation=${encodeURIComponent(value)}`);
			dispatchEvent(new PopStateEvent("popstate"));
		}, id);
		await loaded;
		await queried;
		expect(queries).toContain("?lat=45.00&lon=9.00&km=1600");
	} finally {
		await page.context().close();
	}
}, 600_000);

test("opening a saved simulation with a blank planner point clears the previous point", async () => {
	const page = await open();
	const id = "ri.gotham-artifact.0-0.satellite-simulation.blank-point";
	try {
		await page.route(`**/gotham/api/v1/simulations/${id}`, (route) => route.fulfill({ json: { id, title: "No imaging point", planner: { km: 500, hours: 6, minElevation: 10, sensors: [] } } }));
		await page.getByRole("button", { name: "Pass planner", exact: true }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude", exact: true }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude", exact: true }).fill("9");
		expect(await planner.getByRole("button", { name: "Find imaging passes", exact: true }).isEnabled()).toBe(true);
		const loaded = page.waitForResponse((response) => response.url().endsWith(`/simulations/${id}`));
		await page.evaluate((value) => {
			history.pushState({}, "", `?simulation=${encodeURIComponent(value)}`);
			dispatchEvent(new PopStateEvent("popstate"));
		}, id);
		await loaded;
		await page.getByText("No imaging point", { exact: true }).waitFor();
		expect(await planner.getByRole("spinbutton", { name: "Latitude", exact: true }).inputValue()).toBe("");
		expect(await planner.getByRole("spinbutton", { name: "Longitude", exact: true }).inputValue()).toBe("");
		expect(await planner.getByRole("button", { name: "Find imaging passes", exact: true }).isDisabled()).toBe(true);
		expect(await planner.getByRole("button", { name: "Pick a point on the globe", exact: true }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
}, 600_000);

test("hiding the selected satellite with a catalog filter closes its card and stops following", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude" }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude" }).fill("9");
		await planner.getByRole("spinbutton", { name: "Window (hours)" }).fill("48");
		await planner.getByRole("group", { name: "Sensor types required" }).getByRole("button", { name: "MSI" }).click();
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
		await page.locator(".gx-sat-pass").first().click();
		const card = page.locator(".gx-sat-card");
		expect(await card.locator("h2").textContent()).toBe("LANDSAT 8");
		await card.getByRole("button", { name: "Follow" }).click();
		await card.getByRole("button", { name: "Stop following" }).waitFor();
		await page.getByRole("button", { name: "Sensor capabilities" }).click();
		await page.locator(".gx-sat-row").filter({ hasText: "SAR" }).first().click();
		await card.waitFor({ state: "detached" });
		await page.locator(".gx-sat-row").filter({ hasText: "SAR" }).first().click();
		await page.waitForTimeout(300);
		expect(await card.count()).toBe(0);
	} finally {
		await page.context().close();
	}
});

test("clearing a planner coordinate leaves it empty and blocks the search", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		const lat = planner.getByRole("spinbutton", { name: "Latitude" });
		const lon = planner.getByRole("spinbutton", { name: "Longitude" });
		await lat.fill("45");
		await lon.fill("9");
		const find = page.getByRole("button", { name: "Find imaging passes" });
		expect(await find.isDisabled()).toBe(false);
		await lat.selectText();
		await lat.press("Backspace");
		expect(await lat.inputValue()).toBe("");
		expect(await find.isDisabled()).toBe(true);
		await lat.fill("45");
		expect(await find.isDisabled()).toBe(false);
		await lon.selectText();
		await lon.press("Delete");
		expect(await lon.inputValue()).toBe("");
		expect(await find.isDisabled()).toBe(true);
		await lon.pressSequentially("-73.5");
		expect(await lon.inputValue()).toBe("-73.5");
		await lat.selectText();
		await lat.pressSequentially("-95");
		await lat.blur();
		expect(await lat.inputValue()).toBe("-90");
		expect(await find.isDisabled()).toBe(false);
	} finally {
		await page.context().close();
	}
});

test("keys on a catalog range handle do not drive the simulation clock", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		await page.getByRole("button", { name: "Play", exact: true }).waitFor();
		const time = page.locator(".gx-sat-tl-time");
		const before = await time.textContent();
		const handle = page.locator('aside[aria-label="Sensor capabilities"] [role="slider"]').first();
		await handle.focus();
		await handle.press("Home");
		expect(await time.textContent()).toBe(before);
		await handle.press(" ");
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
		await handle.press("ArrowUp");
		expect(await page.getByRole("button", { name: "Change speed" }).textContent()).toBe("1x");
		expect(await time.textContent()).toBe(before);
	} finally {
		await page.context().close();
	}
});

test("following stays on its satellite when a layer rebuilds the catalog", async () => {
	const page = await open(undefined, false, true);
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude" }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude" }).fill("9");
		await planner.getByRole("spinbutton", { name: "Window (hours)" }).fill("48");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
		await page.locator(".gx-sat-pass").first().click();
		const card = page.locator(".gx-sat-card");
		const name = await card.locator("h2").textContent();
		await card.getByRole("button", { name: "Follow" }).click();
		await card.getByRole("button", { name: "Stop following" }).waitFor();
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		const layers = page.locator('aside[aria-label="Layers"]');
		await layers.getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: "Ocean survey" }).click();
		await page.keyboard.press("Escape");
		await layers.locator(".gx-sat-layer").waitFor();
		await page.waitForTimeout(1200);
		expect(await card.locator("h2").textContent()).toBe(name);
		expect(await card.getByRole("button", { name: "Stop following" }).count()).toBe(1);
		const over = await card.locator("dd").filter({ hasText: "°," }).first().textContent();
		expect(over).toMatch(/^-?\d+\.\d+°, -?\d+\.\d+°$/);
	} finally {
		await page.context().close();
	}
});

test("removing a layer closes the detail card of its selected feature", async () => {
	const page = await open(undefined, false, true);
	try {
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		const layers = page.locator('aside[aria-label="Layers"]');
		await layers.getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: "Coastal imaging stations" }).click();
		await page.keyboard.press("Escape");
		await layers.locator(".gx-sat-layer").waitFor();
		const canvas = page.locator(".gx-sat-canvas");
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Globe canvas is not visible");
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		const card = page.locator(".gx-sat-card").filter({ hasText: "Coastal imaging station" });
		await card.waitFor();
		await layers.getByRole("button", { name: "Remove Coastal imaging stations" }).click();
		await card.waitFor({ state: "detached" });
		expect(await page.locator(".gx-sat-card").count()).toBe(0);
	} finally {
		await page.context().close();
	}
});

test("closing a details card by keyboard keeps focus in the page", async () => {
	const page = await open(undefined, false, true);
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude" }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude" }).fill("9");
		await planner.getByRole("spinbutton", { name: "Window (hours)" }).fill("48");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
		await page.locator(".gx-sat-pass").first().click();
		const card = page.locator(".gx-sat-card");
		const name = await card.locator("h2").textContent();
		const close = card.getByRole("button", { name: "Close details" });
		await close.focus();
		await close.press("Enter");
		await card.waitFor({ state: "detached" });
		await page.waitForTimeout(150);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "")).toContain(`Collection window for ${name}`);
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		const layers = page.locator('aside[aria-label="Layers"]');
		await layers.getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: "Coastal imaging stations" }).click();
		await page.keyboard.press("Escape");
		await layers.locator(".gx-sat-layer").waitFor();
		const canvas = page.locator(".gx-sat-canvas");
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Globe canvas is not visible");
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		await card.waitFor();
		const closeFeature = card.getByRole("button", { name: "Close details" });
		await closeFeature.focus();
		await closeFeature.press("Space");
		await card.waitFor({ state: "detached" });
		await page.waitForTimeout(150);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Simulation time");
	} finally {
		await page.context().close();
	}
});

test("escape while composing text keeps the facet filter open", async () => {
	const page = await open();
	try {
		const panel = page.locator('aside[aria-label="Sensor capabilities"]');
		const toggle = panel.getByRole("button", { name: /^Search / }).first();
		const name = await toggle.getAttribute("aria-label");
		await toggle.click();
		const input = panel.locator("input.bp6-input").first();
		await input.waitFor();
		await input.fill("Ear");
		for (const init of [{ isComposing: true, keyCode: 229 }, { isComposing: false, keyCode: 229 }]) {
			await input.evaluate((element, options) => {
				element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options }));
			}, init);
			await page.waitForTimeout(150);
			expect(await input.count()).toBe(1);
			expect(await input.inputValue()).toBe("Ear");
		}
		await input.press("Escape");
		await input.waitFor({ state: "detached" });
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(name);
	} finally {
		await page.context().close();
	}
});
