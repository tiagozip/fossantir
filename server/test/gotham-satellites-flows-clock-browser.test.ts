import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";
import { assets, browser, catalog, open, root, shell, start, stop, worker } from "./satellites-app";

beforeAll(() => start(chromium), 240_000);

afterAll(stop);

test("dragging along the timeline ruler scrubs the simulation clock", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		await page.getByRole("button", { name: "Play", exact: true }).waitFor();
		const ruler = page.getByRole("slider", { name: "Simulation time" });
		const box = await ruler.boundingBox();
		if (!box) throw new Error("Timeline ruler is not visible");
		const y = box.y + box.height / 2;
		const value = async () => Number(await ruler.getAttribute("aria-valuenow"));
		await page.mouse.move(box.x + box.width * 0.2, y);
		await page.mouse.down();
		const pressed = await value();
		await page.mouse.move(box.x + box.width * 0.7, y, { steps: 8 });
		const dragged = await value();
		expect(dragged).toBeGreaterThan(pressed);
		await page.mouse.move(box.x + box.width * 0.4, y, { steps: 8 });
		const back = await value();
		expect(back).toBeLessThan(dragged);
		await page.mouse.up();
		await page.mouse.move(box.x + box.width * 0.9, y, { steps: 4 });
		expect(await value()).toBe(back);
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
		await page.mouse.move(box.x + box.width * 0.5, y);
		await page.mouse.down({ button: "right" });
		await page.mouse.move(box.x + box.width * 0.9, y, { steps: 4 });
		await page.mouse.up({ button: "right" });
		expect(await value()).toBe(back);
	} finally {
		await page.context().close();
	}
});

test("releasing the primary button stops a chorded globe drag", async () => {
	const page = await open();
	const save = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/gotham/api/v1/simulations"));
	try {
		const canvas = page.locator(".gx-sat-canvas");
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Satellite globe is not visible");
		const x = Math.round(box.x + box.width / 2);
		const y = Math.round(box.y + box.height / 2);
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + 40, y);
		await canvas.dispatchEvent("pointermove", { pointerId: 1, pointerType: "mouse", isPrimary: true, buttons: 2, clientX: x + 120, clientY: y });
		await page.mouse.up();
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).click();
		await page.getByRole("dialog").getByRole("button", { name: "Save as file", exact: true }).click();
		expect((await save).postDataJSON().camera).toMatchObject({ lat: 20, lon: -40 });
	} finally {
		await page.context().close();
	}
});

test("releasing the primary button stops a chorded timeline scrub", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		const ruler = page.getByRole("slider", { name: "Simulation time" });
		const box = await ruler.boundingBox();
		if (!box) throw new Error("Timeline ruler is not visible");
		const y = box.y + box.height / 2;
		const value = async () => Number(await ruler.getAttribute("aria-valuenow"));
		await page.mouse.move(box.x + box.width * 0.2, y);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.4, y);
		await page.mouse.down({ button: "right" });
		await page.mouse.up();
		const released = await value();
		await page.mouse.move(box.x + box.width * 0.8, y);
		expect(await value()).toBe(released);
		await page.mouse.up({ button: "right" });
	} finally {
		await page.context().close();
	}
}, 240_000);

test("the simulation parameters dialog keeps keyboard commands from reaching the simulation clock", async () => {
	const page = await open();
	try {
		const speed = page.getByRole("button", { name: "Change speed" });
		await page.keyboard.press("ArrowUp");
		expect(await speed.textContent()).toBe("10x");
		await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByText("Simulation parameters").click();
		await page.keyboard.press("ArrowDown");
		expect(await speed.textContent()).toBe("10x");
		await page.keyboard.press(" ");
		expect(await page.getByRole("button", { name: "Pause", exact: true }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press("ArrowDown");
		expect(await speed.textContent()).toBe("1x");
	} finally {
		await page.context().close();
	}
});

test("removing the last layer satellites empties the catalog the globe draws", async () => {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	await page.addInitScript(() => {
		const original = Worker.prototype.postMessage;
		(window as unknown as { __loads: number[] }).__loads = [];
		Worker.prototype.postMessage = function postMessage(this: Worker, message: unknown, ...rest: unknown[]) {
			const m = message as { type?: string; sats?: unknown[] };
			if (m?.type === "load") (window as unknown as { __loads: number[] }).__loads.push(m.sats?.length ?? 0);
			return (original as (this: Worker, message: unknown, ...rest: unknown[]) => void).call(this, message, ...rest);
		};
	});
	await context.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname;
		if (path === "/workspace/satellites") return route.fulfill({ contentType: "text/html", body: shell });
		if (path === "/core.css") return route.fulfill({ path: join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		if (path === "/gotham/assets/satellites-worker.js") return route.fulfill({ contentType: "text/javascript", body: worker });
		if (path === "/gotham/api/satellites") return route.fulfill({ json: { refreshedAt: "2026-11-20T00:00:00.000Z", count: 0, satellites: [] } });
		if (path === "/gotham/api/live/sources") return route.fulfill({ json: { data: [{ id: "survey", name: "Ocean survey", kind: "tle", refreshSeconds: 60, color: "#AB83D9", icon: "satellite", builtin: false }] } });
		if (path === "/gotham/api/live/sources/survey/data") return route.fulfill({ json: { id: "survey", kind: "tle", fetchedAt: new Date().toISOString(), orbits: [{ NORAD_CAT_ID: 12345, OBJECT_NAME: "OCEAN OBSERVER", EPOCH: "2026-11-20T00:00:00Z", MEAN_MOTION: 15, ECCENTRICITY: 0.001, INCLINATION: 98, RA_OF_ASC_NODE: 0, ARG_OF_PERICENTER: 0, MEAN_ANOMALY: 0 }] } });
		if (url.href.startsWith("https://server.arcgisonline.com")) return route.abort();
		const asset = assets.outputs.find((o) => o.path.endsWith(path.replace("app.", "main.")));
		if (asset) return route.fulfill({ contentType: asset.type, body: await asset.text() });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://localhost/workspace/satellites");
	await page.waitForTimeout(3000);
	try {
		const loads = () => page.evaluate(() => (window as unknown as { __loads: number[] }).__loads);
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		const layers = page.locator('aside[aria-label="Layers"]');
		await layers.getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: "Ocean survey" }).click();
		await page.keyboard.press("Escape");
		await layers.locator(".gx-sat-layer").waitFor();
		await page.waitForFunction(() => (window as unknown as { __loads: number[] }).__loads.includes(1), undefined, { timeout: 10000 });
		await layers.getByRole("button", { name: "Remove Ocean survey" }).click();
		await layers.locator(".gx-sat-layer").waitFor({ state: "detached" });
		await page.waitForFunction(() => (window as unknown as { __loads: number[] }).__loads.at(-1) === 0, undefined, { timeout: 10000 });
		expect((await loads()).at(-1)).toBe(0);
	} finally {
		await context.close();
	}
});

test("the globe menu keeps keyboard commands from reaching the simulation clock", async () => {
	const page = await open();
	try {
		const speed = page.getByRole("button", { name: "Change speed" });
		await page.keyboard.press("ArrowUp");
		expect(await speed.textContent()).toBe("10x");
		await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
		const menu = page.locator(".gx-sat-menu");
		await page.locator(".gx-sat-canvas").click({ button: "right", position: { x: 600, y: 360 } });
		await menu.waitFor();
		await page.keyboard.press("ArrowDown");
		expect(await speed.textContent()).toBe("10x");
		await page.keyboard.press(" ");
		expect(await page.getByRole("button", { name: "Pause", exact: true }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		await page.keyboard.press("ArrowDown");
		expect(await speed.textContent()).toBe("1x");
	} finally {
		await page.context().close();
	}
});

test("holding space toggles playback once", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
		await page.evaluate(() => {
			for (const repeat of [false, true, true, true]) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: " ", repeat, bubbles: true, cancelable: true }));
		});
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
		await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true })));
		await page.keyboard.press(" ");
		expect(await page.getByRole("button", { name: "Pause", exact: true }).count()).toBe(1);
		const ruler = page.getByRole("slider", { name: "Simulation time" });
		await ruler.focus();
		await ruler.evaluate((el) => {
			for (const repeat of [false, true]) el.dispatchEvent(new KeyboardEvent("keydown", { key: " ", repeat, bubbles: true, cancelable: true }));
		});
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
});

test("a double activation of find imaging passes runs the worker once", async () => {
	const page = await open();
	try {
		await page.addInitScript(() => {
			const original = Worker.prototype.postMessage;
			(window as unknown as { __passPosts: number }).__passPosts = 0;
			Worker.prototype.postMessage = function postMessage(this: Worker, message: unknown, ...rest: unknown[]) {
				if ((message as { type?: string })?.type === "passes") (window as unknown as { __passPosts: number }).__passPosts++;
				return (original as (this: Worker, message: unknown, ...rest: unknown[]) => void).call(this, message, ...rest);
			};
		});
		await page.reload();
		await page.locator('aside[aria-label="Sensor capabilities"]').waitFor();
		await page.waitForTimeout(3000);
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude" }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude" }).fill("9");
		await planner.getByRole("spinbutton", { name: "Window (hours)" }).fill("48");
		const posts = () => page.evaluate(() => (window as unknown as { __passPosts: number }).__passPosts);
		await page.getByRole("button", { name: "Find imaging passes" }).evaluate((button: HTMLElement) => {
			button.click();
			button.click();
		});
		await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
		expect(await posts()).toBe(1);
		await planner.getByRole("spinbutton", { name: "Area radius (km)" }).fill("1200");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
		expect(await posts()).toBe(2);
	} finally {
		await page.context().close();
	}
});

test("opening a saved simulation with a camera stops following the previous satellite", async () => {
	const page = await open();
	const id = "ri.gotham-artifact.0-0.satellite-simulation.camera";
	try {
		await page.route(`**/gotham/api/v1/simulations/${id}`, (route) => route.fulfill({ json: { id, title: "Wide view", camera: { lat: -30, lon: 100, dist: 3 }, planner: { km: 500, hours: 12, minElevation: 10, sensors: [] } } }));
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude" }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude" }).fill("9");
		await planner.getByRole("spinbutton", { name: "Window (hours)" }).fill("48");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		await page.locator(".gx-sat-pass").first().waitFor({ timeout: 30000 });
		await page.locator(".gx-sat-pass").first().click();
		const card = page.locator(".gx-sat-card");
		await card.getByRole("button", { name: "Follow" }).click();
		await card.getByRole("button", { name: "Stop following" }).waitFor();
		await page.evaluate((rid) => {
			history.pushState({}, "", `?simulation=${rid}`);
			dispatchEvent(new PopStateEvent("popstate"));
		}, id);
		await card.getByRole("button", { name: "Follow", exact: true }).waitFor({ timeout: 10000 });
		expect(await card.getByRole("button", { name: "Stop following" }).count()).toBe(0);
	} finally {
		await page.context().close();
	}
});

test("typing a simulation time is not overwritten by the running clock", async () => {
	const page = await open();
	try {
		const speed = page.getByRole("button", { name: "Change speed" });
		await speed.click();
		await speed.click();
		expect(await speed.textContent()).toBe("60x");
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).click();
		const field = page.getByLabel("Simulation time (UTC)");
		await field.click();
		await field.pressSequentially("12052026", { delay: 220 });
		expect((await field.inputValue()).slice(0, 10)).toBe("2026-12-05");
		await field.fill("2026-12-05T10:30");
		await page.waitForTimeout(1500);
		expect(await field.inputValue()).toBe("2026-12-05T10:30");
		const ruler = page.getByRole("slider", { name: "Simulation time" });
		expect((await ruler.getAttribute("aria-valuetext"))?.slice(0, 13)).toBe("2026-12-05T10");
		await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).focus();
		await page.waitForTimeout(600);
		expect(await field.inputValue()).not.toBe("2026-12-05T10:30");
	} finally {
		await page.context().close();
	}
});

test("escape leaves point picking without choosing a point", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		await page.getByRole("button", { name: "Pick a point on the globe" }).click({ force: true, timeout: 10000 });
		const picking = page.getByRole("button", { name: "Click a point on the globe" });
		await picking.waitFor({ timeout: 10000 });
		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			await page.evaluate((flags) => {
				document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...flags }));
			}, options);
			expect(await picking.count()).toBe(1);
		}
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Pick a point on the globe" }).waitFor();
		const planner = page.locator("aside[aria-label=\"Pass planner\"]");
		expect(await planner.locator("input").first().inputValue()).toBe("");
	} finally {
		await page.context().close();
	}
});

const noStateWorker = 'self.onmessage=(event)=>{const msg=event.data;if(msg.type==="load"){postMessage({type:"loaded",count:msg.sats.length});return;}if(msg.type==="passes"){const now=Date.now();postMessage({type:"passes",req:msg.req,passes:[{id:39084,start:now+600000,end:now+900000,peak:now+750000,elevation:62,distance:310}],total:1});}};';

test("center and follow stay out of reach while a satellite has no position", async () => {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	await context.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname;
		if (path === "/workspace/satellites") return route.fulfill({ contentType: "text/html", body: shell });
		if (path === "/core.css") return route.fulfill({ path: join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		if (path === "/gotham/assets/satellites-worker.js") return route.fulfill({ contentType: "text/javascript", body: noStateWorker });
		if (path === "/gotham/api/satellites") return route.fulfill({ json: catalog });
		if (url.href.startsWith("https://server.arcgisonline.com")) return route.abort();
		const asset = assets.outputs.find((o) => o.path.endsWith(path.replace("app.", "main.")));
		if (asset) return route.fulfill({ contentType: asset.type, body: await asset.text() });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://localhost/workspace/satellites", { waitUntil: "domcontentloaded" });
	await page.waitForTimeout(3000);
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude" }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude" }).fill("9");
		await planner.getByRole("button", { name: "Find imaging passes" }).click();
		const row = planner.locator(".gx-sat-pass").first();
		await row.waitFor({ timeout: 30000 });
		await row.click();
		const card = page.locator(".gx-sat-card");
		await card.waitFor();
		const altitude = card.locator("dt", { hasText: "Altitude" }).locator("xpath=following-sibling::dd[1]");
		expect(await altitude.textContent()).toBe("…");
		const center = card.getByRole("button", { name: "Center on globe" });
		const follow = card.getByRole("button", { name: "Follow", exact: true });
		expect(await center.isDisabled()).toBe(true);
		expect(await follow.isDisabled()).toBe(true);
		expect(await card.locator("dt", { hasText: "Over" }).count()).toBe(0);
		expect(await card.textContent()).not.toContain("NaN");
	} finally {
		await context.close();
	}
}, 240_000);

test("reselecting a satellite outside its collection window clears the chosen pass", async () => {
	const page = await open();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude" }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude" }).fill("9");
		await planner.getByRole("spinbutton", { name: "Minimum elevation (\u00b0)" }).fill("5");
		await planner.getByRole("button", { name: "Find imaging passes" }).click();
		const row = planner.locator(".gx-sat-pass").first();
		await row.waitFor({ timeout: 60000 });
		const name = await row.locator(".gx-sat-pass-name").textContent();
		const bar = page.locator(`.gx-sat-tl-pass[data-sat]`).first();
		await row.click();
		await bar.waitFor();
		expect(await bar.getAttribute("aria-pressed")).toBe("true");
		const card = page.locator(".gx-sat-card");
		await card.waitFor();
		await card.getByRole("button", { name: "Center on globe" }).click();
		await page.waitForTimeout(400);
		const canvas = page.locator(".gx-sat-canvas");
		const box = await canvas.boundingBox();
		expect(box).not.toBeNull();
		const cx = Math.round((box?.width ?? 0) / 2);
		const cy = Math.round((box?.height ?? 0) / 2);
		const menu = page.locator(".gx-sat-menu");
		let at: [number, number] | undefined;
		for (const [dx, dy] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [3, 3], [-3, -3]]) {
			await canvas.click({ button: "right", position: { x: cx + dx, y: cy + dy }, force: true });
			await menu.waitFor();
			const found = (await menu.getByRole("menuitem", { name: `Show ${name}` }).count()) === 1;
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
			await page.locator(".bp6-context-menu-backdrop").waitFor({ state: "detached" });
			if (found) {
				at = [cx + dx, cy + dy];
				break;
			}
		}
		expect(at).not.toBeUndefined();
		await card.getByRole("button", { name: "Close details" }).click();
		await card.waitFor({ state: "detached" });
		expect(await bar.getAttribute("aria-pressed")).toBe("false");
		await canvas.click({ button: "right", position: { x: at?.[0] ?? cx, y: at?.[1] ?? cy }, force: true });
		await menu.waitFor();
		await menu.getByRole("menuitem", { name: `Show ${name}` }).click();
		await menu.waitFor({ state: "hidden" });
		await card.waitFor();
		expect(await bar.getAttribute("aria-pressed")).toBe("false");
		expect(await planner.locator(".gx-sat-pass.bp6-active").count()).toBe(0);
	} finally {
		await page.context().close();
	}
}, 240_000);
