import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium, type Page } from "playwright";

let output: string;
const origin = "http://localhost:8962";

beforeAll(async () => {
	output = await mkdtemp(resolve(tmpdir(), "gotham-video-composition-"));
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gotham-video-flows.tsx")], outdir: output, target: "browser", format: "iife" });
	expect(build.success).toBe(true);
});

afterAll(async () => {
	await rm(output, { recursive: true, force: true });
});

const mount = async (page: Page, saved = false) => {
	let writes = 0;
	const clip = { id: "clip-one", sourceId: "feed-airport", start: 0, end: 120, annotations: [{ id: "note-one", t: 35, text: "Apron inspection", status: "Unvalidated" }] };
	await page.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		if (url.origin !== origin) return route.abort();
		if (["POST", "PUT", "DELETE"].includes(route.request().method())) writes++;
		if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
		if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
		if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
		if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: clip });
		if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
		if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor airport", latitude: 51, longitude: 0 }] } });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto(`${origin}/workspace/fmv-player${saved ? "?clip=clip-one" : ""}`);
	await page.getByRole("slider", { name: "Timeline" }).waitFor();
	return () => writes;
};

test("video menus ignore composing activation, navigation and dismissal keys", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		const writes = await mount(page);
		const actions = page.getByRole("button", { name: "Actions", exact: true });
		const composing = async (key: string, legacy: boolean) => {
			await actions.evaluate((element, value) => {
				for (const type of ["keydown", "keyup"]) element.dispatchEvent(new KeyboardEvent(type, { key: value.key, bubbles: true, cancelable: true, isComposing: !value.legacy, keyCode: value.legacy ? 229 : 0 }));
			}, { key, legacy });
			await page.waitForTimeout(100);
		};
		await actions.focus();
		for (const legacy of [false, true]) {
			for (const key of ["Enter", " "]) {
				await composing(key, legacy);
				expect(await actions.getAttribute("aria-expanded")).toBe("false");
			}
		}
		await actions.press("Enter");
		await page.getByRole("menuitem", { name: "Save clip", exact: true }).waitFor();
		await page.waitForFunction(() => !document.querySelector(".bp6-popover-enter, .bp6-popover-enter-active, .bp6-popover-appear, .bp6-popover-appear-active"));
		expect(await page.getByRole("menuitem", { name: "Save clip", exact: true }).evaluate((element) => document.activeElement === element ? "Save clip" : document.activeElement?.outerHTML)).toBe("Save clip");
		await actions.focus();
		for (const legacy of [false, true]) {
			for (const key of ["Enter", " ", "Escape"]) {
				await composing(key, legacy);
				expect(await actions.getAttribute("aria-expanded")).toBe("true");
			}
		}
		const save = page.getByRole("menuitem", { name: "Save clip", exact: true });
		for (const legacy of [false, true]) {
			await save.focus();
			for (const key of ["Enter", " "]) {
				await save.evaluate((element, value) => {
					element.dispatchEvent(new KeyboardEvent("keydown", { key: value.key, bubbles: true, cancelable: true, isComposing: !value.legacy, keyCode: value.legacy ? 229 : 0 }));
					element.dispatchEvent(new KeyboardEvent("keyup", { key: value.key, bubbles: true, cancelable: true }));
				}, { key, legacy });
				expect(await actions.getAttribute("aria-expanded")).toBe("true");
				expect(writes()).toBe(0);
			}
			await save.evaluate((element, legacy) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), legacy);
			expect(await save.evaluate((element) => document.activeElement === element)).toBe(true);
			await save.evaluate((element, legacy) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), legacy);
			expect(await actions.getAttribute("aria-expanded")).toBe("true");
		}
		await save.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Mark in", exact: true }).evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("Escape");
		expect(await actions.getAttribute("aria-expanded")).toBe("false");
		await page.waitForTimeout(400);
		await actions.press("Space");
		await page.getByRole("menuitem", { name: "Save clip", exact: true }).waitFor();
		expect(await actions.getAttribute("aria-expanded")).toBe("true");
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard-opened Actions consistently focuses its first command after source hover", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		await mount(page);
		const actions = page.getByRole("button", { name: "Actions", exact: true });
		for (let iteration = 0; iteration < 12; iteration++) {
			await page.locator(".gx-vd-source:not(.gx-vd-other)").hover();
			await actions.press("Enter");
			const first = page.getByRole("menuitem", { name: "Save clip", exact: true });
			await first.waitFor();
			await page.waitForFunction(() => !document.querySelector(".bp6-popover-enter, .bp6-popover-enter-active, .bp6-popover-appear, .bp6-popover-appear-active"));
			expect(await first.evaluate((element) => document.activeElement === element ? "Save clip" : document.activeElement?.outerHTML)).toBe("Save clip");
			await page.keyboard.press("Escape");
			await first.waitFor({ state: "detached" });
		}
	} finally {
		await browser.close();
	}
}, 240_000);

test("player seek and shortcuts ignore both composition signals", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		const writes = await mount(page);
		const timeline = page.getByRole("slider", { name: "Timeline" });
		await timeline.focus();
		await timeline.press("PageUp");
		expect(await timeline.getAttribute("aria-valuenow")).toBe("15");
		for (const legacy of [false, true]) {
			for (const target of [timeline, page.locator("body")]) {
				for (const key of ["ArrowLeft", "ArrowRight", "Home", "End", " ", "i"]) {
					const prevented = await target.evaluate((element, value) => !element.dispatchEvent(new KeyboardEvent("keydown", { key: value.key, bubbles: true, cancelable: true, isComposing: !value.legacy, keyCode: value.legacy ? 229 : 0 })), { key, legacy });
					expect(prevented).toBe(false);
					expect(await timeline.getAttribute("aria-valuenow")).toBe("15");
					expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
				}
			}
		}
		expect(writes()).toBe(0);
		await timeline.press("ArrowRight");
		expect(await timeline.getAttribute("aria-valuenow")).toBe("16");
	} finally {
		await browser.close();
	}
}, 240_000);

test("object search preserves composing text and does not prevent candidate keys", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 676 } });
		const writes = await mount(page, true);
		await page.getByRole("button", { name: /^Apron inspection/ }).click();
		const link = page.getByRole("button", { name: "Link to object", exact: true });
		await link.click();
		const search = page.getByPlaceholder("Find object", { exact: true });
		await search.waitFor();
		await search.fill("Harbor");
		await page.getByRole("menuitem", { name: "Harbor airport", exact: true }).waitFor();
		for (const legacy of [false, true]) {
			await search.focus();
			for (const key of ["ArrowDown", "Enter", "Escape"]) {
				const prevented = await search.evaluate((element, value) => !element.dispatchEvent(new KeyboardEvent("keydown", { key: value.key, bubbles: true, cancelable: true, isComposing: !value.legacy, keyCode: value.legacy ? 229 : 0 })), { key, legacy });
				expect(prevented).toBe(false);
				expect(await search.evaluate((element) => document.activeElement === element)).toBe(true);
				expect(await link.getAttribute("aria-expanded")).toBe("true");
			}
		}
		expect(await search.inputValue()).toBe("Harbor");
		expect(writes()).toBe(0);
		await search.press("Escape");
		expect(await link.getAttribute("aria-expanded")).toBe("false");
	} finally {
		await browser.close();
	}
}, 240_000);
