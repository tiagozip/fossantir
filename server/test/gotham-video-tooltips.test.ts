import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { pauseSoon } from "./clock-pause";

let output: string;
const origin = "http://localhost:8964";

beforeAll(async () => {
	output = await mkdtemp(resolve(tmpdir(), "gotham-video-tooltips-"));
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gotham-video-flows.tsx")], outdir: output, target: "browser", format: "iife" });
	expect(build.success).toBe(true);
});

afterAll(async () => {
	await rm(output, { recursive: true, force: true });
});

test("icon-only video controls show hover tooltips without moving or taking focus", async () => {
	const browser = await chromium.launch();
	const clip = { id: "clip-one", title: "Apron review", sourceId: "feed-airport", start: 0, end: 120, annotations: [{ id: "note-one", t: 35, text: "Service vehicle", status: "Unvalidated" }] };
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", displayName: "Reader" } });
			if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: clip });
			if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player?clip=clip-one`);
		await page.getByRole("button", { name: "Observation: Service vehicle" }).waitFor();
		await page.getByRole("button", { name: /^Service vehicle/ }).click();
		await page.getByRole("button", { name: "Delete observation" }).waitFor();
		await page.getByPlaceholder(/Tag observation/).fill("Fuel truck");
		const tooltip = page.locator(".bp6-tooltip");
		for (const label of ["Full screen", "Go to start", "Back one second", "Forward one second", "Close clip", "Delete observation", "Add observation"]) {
			const button = page.getByRole("button", { name: label, exact: true });
			const before = await button.boundingBox();
			expect(await button.evaluate((element) => element.parentElement?.classList.contains("bp6-popover-target") ?? false)).toBe(false);
			await button.hover();
			await tooltip.filter({ hasText: label }).waitFor({ timeout: 5000 });
			expect(await tooltip.count()).toBe(1);
			expect(await tooltip.evaluate((element) => getComputedStyle(element).pointerEvents)).toBe("none");
			const box = await tooltip.boundingBox();
			expect(box).not.toBeNull();
			if (!box) throw new Error("Missing tooltip");
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(1154);
			expect(box.y).toBeGreaterThanOrEqual(0);
			expect(await button.boundingBox()).toEqual(before);
			await page.mouse.move(600, 300);
			await tooltip.waitFor({ state: "detached", timeout: 5000 });
		}
		await page.getByRole("button", { name: "Go to start", exact: true }).focus();
		await page.waitForTimeout(600);
		expect(await tooltip.count()).toBe(0);
		await page.getByRole("button", { name: "Back one second", exact: true }).hover();
		await tooltip.filter({ hasText: "Back one second" }).waitFor({ timeout: 5000 });
		await page.mouse.down();
		await page.mouse.up();
		expect(await page.getByRole("button", { name: "Back one second", exact: true }).evaluate((element) => document.activeElement === element)).toBe(true);
		await page.mouse.move(600, 300);
		await tooltip.waitFor({ state: "detached" });
		const back = page.getByRole("button", { name: "Back one second", exact: true });
		await back.focus();
		await back.hover();
		await tooltip.filter({ hasText: "Back one second" }).waitFor();
		for (const legacy of [false, true]) {
			const prevented = await back.evaluate((element, legacy) => !element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), legacy);
			expect(prevented).toBe(false);
			expect(await tooltip.isVisible()).toBe(true);
		}
		await page.keyboard.press("Escape");
		await tooltip.waitFor({ state: "detached", timeout: 5000 });
		expect(await back.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.mouse.move(600, 300);
		await back.hover();
		await tooltip.filter({ hasText: "Back one second" }).waitFor();
		expect(await tooltip.isVisible()).toBe(true);
		const tag = page.getByPlaceholder(/Tag observation/);
		await tag.focus();
		for (const legacy of [false, true]) {
			const prevented = await tag.evaluate((element, legacy) => !element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), legacy);
			expect(prevented).toBe(false);
			expect(await tooltip.isVisible()).toBe(true);
			expect(await tag.evaluate((element) => document.activeElement === element)).toBe(true);
		}
		await page.keyboard.press("Escape");
		await tooltip.waitFor({ state: "detached" });
		expect(await tag.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.mouse.move(600, 300);
		await back.hover();
		await tooltip.filter({ hasText: "Back one second" }).waitFor({ timeout: 5000 });
		await page.evaluate(() => history.pushState(null, "", `${location.search}#review`));
		await page.goBack();
		await tooltip.waitFor({ state: "detached", timeout: 3000 });
		expect(await tag.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.mouse.move(600, 300);
		await page.evaluate(() => history.pushState(null, "", `${location.search}#pending-tip`));
		await page.getByRole("button", { name: "Full screen", exact: true }).hover();
		expect(await tooltip.count()).toBe(0);
		await page.goBack();
		await page.waitForTimeout(800);
		expect(await tooltip.count()).toBe(0);
		await page.mouse.move(600, 300);
		await page.getByRole("button", { name: "Full screen", exact: true }).hover();
		await tooltip.filter({ hasText: "Full screen" }).waitFor({ timeout: 5000 });
		await page.mouse.move(600, 300);
		await tooltip.waitFor({ state: "detached", timeout: 5000 });
		await back.hover();
		for (const legacy of [false, true]) {
			const prevented = await back.evaluate((element, legacy) => !element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), legacy);
			expect(prevented).toBe(false);
		}
		await tooltip.filter({ hasText: "Back one second" }).waitFor({ timeout: 5000 });
		await page.mouse.move(600, 300);
		await tooltip.waitFor({ state: "detached", timeout: 5000 });
		await back.hover();
		expect(await tooltip.count()).toBe(0);
		await page.keyboard.press("Escape");
		await page.waitForTimeout(700);
		expect(await tooltip.count()).toBe(0);
		await page.mouse.move(600, 300);
		await back.hover();
		await tooltip.filter({ hasText: "Back one second" }).waitFor({ timeout: 5000 });
		await page.mouse.move(600, 300);
		await tooltip.waitFor({ state: "detached", timeout: 5000 });
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape cancels a pending tooltip before its hover delay", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player`);
		const back = page.getByRole("button", { name: "Back one second", exact: true });
		await back.waitFor();
		await page.mouse.move(600, 300);
		await pauseSoon(page);
		await back.hover();
		const tooltip = page.locator(".bp6-tooltip").filter({ hasText: "Back one second" });
		expect(await tooltip.count()).toBe(0);
		await page.keyboard.press("Escape");
		await page.clock.runFor(1000);
		expect(await tooltip.count()).toBe(0);
		await page.mouse.move(600, 300);
		await back.hover();
		await page.clock.runFor(1000);
		await tooltip.waitFor({ state: "visible", timeout: 60000 });
		expect(await tooltip.isVisible()).toBe(true);
		await page.mouse.move(600, 300);
		await page.clock.runFor(1000);
		await tooltip.waitFor({ state: "detached", timeout: 60000 });
		expect(await tooltip.count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("timeline markers show hover paint and an unclipped keyboard focus ring", async () => {
	const browser = await chromium.launch();
	const clip = { id: "clip-one", title: "Apron review", sourceId: "feed-airport", start: 0, end: 120, annotations: [{ id: "note-one", t: 35, text: "Service vehicle", status: "Unvalidated" }] };
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", displayName: "Reader" } });
			if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: clip });
			if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player?clip=clip-one`);
		const marker = page.getByRole("button", { name: "Observation: Service vehicle" });
		await marker.waitFor();
		const style = () => marker.evaluate((element) => {
			const computed = getComputedStyle(element);
			return { fill: computed.backgroundColor, clip: computed.clipPath, outline: computed.outlineStyle, width: computed.outlineWidth };
		});
		expect(await style()).toMatchObject({ fill: "rgb(200, 118, 25)", clip: expect.stringContaining("polygon") });
		expect(await marker.getAttribute("title")).toBeNull();
		await marker.hover();
		expect((await style()).fill).toBe("rgb(240, 160, 80)");
		await page.locator(".bp6-tooltip").filter({ hasText: "Service vehicle" }).waitFor({ timeout: 5000 });
		expect(await marker.evaluate((element) => element.parentElement?.classList.contains("gx-vd-rail") ?? false)).toBe(true);
		await page.mouse.move(600, 300);
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		await page.getByRole("button", { name: "Go to start", exact: true }).focus();
		await page.keyboard.press("Tab");
		await page.locator(".gx-vd-timeline").focus();
		await page.keyboard.press("Tab");
		expect(await marker.evaluate((element) => document.activeElement === element)).toBe(true);
		const focused = await style();
		expect(focused.clip).toBe("none");
		expect(focused.outline).toBe("solid");
		expect(Number.parseFloat(focused.width)).toBeGreaterThanOrEqual(2);
		const box = await marker.boundingBox();
		if (!box) throw new Error("Missing marker");
		const shot = await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
		const pixels = await page.evaluate(async (data) => {
			const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
			const canvas = new OffscreenCanvas(image.width, image.height);
			const context = canvas.getContext("2d");
			if (!context) return [];
			context.drawImage(image, 0, 0);
			const at = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3));
			return [at(Math.floor(image.width / 2), 1), at(1, image.height - 2)];
		}, shot.toString("base64"));
		expect(pixels[0]).toEqual([200, 118, 25]);
		expect(pixels[1]).not.toEqual([200, 118, 25]);
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await marker.evaluate((element) => {
			const computed = getComputedStyle(element);
			const probe = document.createElement("span");
			probe.style.color = "Highlight";
			document.body.append(probe);
			const highlight = getComputedStyle(probe).color;
			probe.remove();
			return { outline: computed.outlineColor, highlight, mark: computed.getPropertyValue("--gx-vd-mark").trim() };
		});
		expect(forced.outline).toBe(forced.highlight);
		expect(forced.mark).toBe("ButtonText");
	} finally {
		await browser.close();
	}
}, 240_000);

test("footer messages announce failures as alerts and progress as status", async () => {
	const browser = await chromium.launch();
	const clip = { id: "clip-one", title: "Apron review", sourceId: "feed-airport", start: 0, end: 120, annotations: [] };
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.addInitScript(() => {
			HTMLElement.prototype.requestFullscreen = () => Promise.reject(new Error("Denied"));
		});
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
			if (url.pathname === "/gotham/api/v1/clips/clip-one") {
				if (route.request().method() === "PUT") return route.fulfill({ json: { ...clip, ...route.request().postDataJSON(), updatedAt: "2026-11-28T14:00:00Z" } });
				return route.fulfill({ json: clip });
			}
			if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player?clip=clip-one`);
		await page.getByRole("slider", { name: "Timeline" }).waitFor();
		await page.getByRole("button", { name: "Full screen", exact: true }).click();
		const alert = page.getByRole("alert").filter({ hasText: "Could not enter full screen" });
		await alert.waitFor({ timeout: 5000 });
		expect(await alert.evaluate((element) => element.classList.contains("gx-vd-saved"))).toBe(true);
		await page.getByPlaceholder(/Tag observation/).fill("Fuel truck");
		await page.keyboard.press("Enter");
		await page.getByRole("status").filter({ hasText: /^Saved / }).waitFor({ timeout: 10000 });
		expect(await page.getByRole("alert").filter({ hasText: "Could not enter full screen" }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("the expanded observation keeps a distinct left accent in forced colors", async () => {
	const browser = await chromium.launch();
	const clip = { id: "clip-one", title: "Apron review", sourceId: "feed-airport", start: 0, end: 120, annotations: [{ id: "note-one", t: 35, text: "Service vehicle", status: "Unvalidated" }, { id: "note-two", t: 60, text: "Fuel truck", status: "Unvalidated" }] };
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.emulateMedia({ forcedColors: "active" });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
			if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: clip });
			if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player?clip=clip-one`);
		await page.getByRole("button", { name: "Observation: Service vehicle" }).waitFor();
		await page.getByRole("button", { name: /^Service vehicle/ }).click();
		await page.getByRole("button", { name: "Delete observation" }).waitFor();
		const edges = await page.evaluate(() => {
			const probe = document.createElement("span");
			probe.style.color = "Highlight";
			document.body.append(probe);
			const highlight = getComputedStyle(probe).color;
			probe.remove();
			const left = (element: Element | null) => {
				if (!element) return { color: "", width: 0 };
				const computed = getComputedStyle(element);
				return { color: computed.borderLeftColor, width: Number.parseFloat(computed.borderLeftWidth) };
			};
			return { highlight, open: left(document.querySelector(".gx-vd-note.gx-on")), closed: left(document.querySelector(".gx-vd-note:not(.gx-on)")) };
		});
		expect(edges.open.color).toBe(edges.highlight);
		expect(edges.open.width).toBeGreaterThanOrEqual(3);
		expect(edges.closed.color).not.toBe(edges.highlight);
		expect(edges.closed.width).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("read-only snapshots disable the tagging triggers instead of showing dead buttons", async () => {
	const browser = await chromium.launch();
	const clip = { id: "clip-one", title: "Apron review", sourceId: "feed-airport", start: 0, end: 120, annotations: [{ id: "note-one", t: 35, text: "Service vehicle", status: "Validated" }] };
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" data-public-token="fixture"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
			if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: clip });
			if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player?clip=clip-one`);
		await page.locator(".gx-vd-note-head").waitFor({ timeout: 60000 });
		await page.locator(".gx-vd-note-head").click();
		await page.locator(".gx-vd-note-body").waitFor();
		for (const selector of [".gx-vd-select", ".gx-vd-qc .bp6-button", ".gx-vd-linked"]) {
			const trigger = page.locator(selector);
			expect(await trigger.evaluate((element) => ({ disabled: (element as HTMLButtonElement).disabled, tab: (element as HTMLElement).tabIndex, cursor: getComputedStyle(element).cursor }))).toEqual({ disabled: true, tab: -1, cursor: "not-allowed" });
		}
		expect(await page.locator(".gx-vd-qc .bp6-button").innerText()).toBe("Validated");
		await page.locator(".gx-vd-qc .bp6-button").click({ force: true });
		await page.waitForTimeout(300);
		expect(await page.locator(".bp6-popover").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("the empty source state explains where cameras come from", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "nowhere", name: "Unplaced airport" }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player`);
		const heading = page.getByRole("heading", { name: "No video sources", exact: true });
		await heading.waitFor({ timeout: 60000 });
		const description = page.locator(".bp6-non-ideal-state-visual ~ div, .bp6-non-ideal-state > div").filter({ hasText: "Cameras appear here for airports that have a location." });
		expect(await description.count()).toBeGreaterThan(0);
		for (const width of [1154, 320, 240]) {
			await page.setViewportSize({ width, height: 480 });
			const box = await page.getByText("Cameras appear here for airports that have a location.").boundingBox();
			if (!box) throw new Error("Missing description");
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(width);
		}
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("the observations toggle lightens on hover like the cards beside it", async () => {
	const browser = await chromium.launch();
	const clip = { id: "clip-one", title: "Apron review", sourceId: "feed-airport", start: 0, end: 120, annotations: [{ id: "note-one", t: 35, text: "Service vehicle", status: "Validated" }] };
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
			if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: clip });
			if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player?clip=clip-one`);
		const toggle = page.locator(".gx-vd-count-toggle");
		await toggle.waitFor({ timeout: 60000 });
		const color = () => toggle.evaluate((element) => getComputedStyle(element).color);
		expect(await color()).toBe("rgb(171, 179, 191)");
		await toggle.hover();
		expect(await color()).toBe("rgb(246, 247, 249)");
		expect(await page.locator(".gx-vd-count:not(.gx-vd-count-toggle)").count()).toBe(0);
		await page.mouse.move(600, 300);
		expect(await color()).toBe("rgb(171, 179, 191)");
		await toggle.click();
		expect(await toggle.getAttribute("aria-expanded")).toBe("false");
		await page.mouse.move(600, 300);
		expect(await color()).toBe("rgb(171, 179, 191)");
	} finally {
		await browser.close();
	}
}, 240_000);

test("a read-only clip with a missing source does not suggest a disabled picker", async () => {
	const browser = await chromium.launch();
	const clip = { id: "clip-one", title: "Apron review", sourceId: "feed-retired", start: 0, end: 60, annotations: [] };
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" data-public-token="fixture"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
			if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: clip });
			if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player?clip=clip-one`);
		await page.getByRole("heading", { name: "No source selected", exact: true }).waitFor({ timeout: 60000 });
		expect(await page.locator(".gx-vd-select").isDisabled()).toBe(true);
		expect(await page.getByText("The camera for this clip is unavailable.", { exact: true }).count()).toBe(1);
		expect(await page.getByText("Choose a camera from the source picker to start tagging.", { exact: true }).count()).toBe(0);
		expect(await page.getByRole("slider", { name: "Timeline" }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("the no-source state points to the source picker", async () => {
	const browser = await chromium.launch();
	const clip = { id: "clip-one", title: "Apron review", sourceId: "feed-retired", start: 0, end: 60, annotations: [] };
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
			if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: clip });
			if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player?clip=clip-one`);
		const heading = page.getByRole("heading", { name: "No source selected", exact: true });
		await heading.waitFor({ timeout: 60000 });
		const description = page.getByText("Choose a camera from the source picker to start tagging.", { exact: true });
		expect(await description.count()).toBe(1);
		expect(await page.locator(".gx-vd-select").isVisible()).toBe(true);
		for (const width of [1154, 320, 240]) {
			await page.setViewportSize({ width, height: 480 });
			const box = await description.boundingBox();
			if (!box) throw new Error("Missing description");
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(width);
		}
		expect(await page.getByRole("slider", { name: "Timeline" }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);
