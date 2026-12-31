import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium, type Page } from "playwright";

let output: string;
const origin = "http://localhost:8961";
const fonts = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
] as const;
const fontStyles = fonts.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};src:url(/fonts/${hash}.woff2) format("woff2")}`).join("\n");

beforeAll(async () => {
	output = await mkdtemp(resolve(tmpdir(), "gotham-video-marker-"));
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gotham-video-flows.tsx")], outdir: output, target: "browser", format: "iife" });
	expect(build.success).toBe(true);
});

afterAll(async () => {
	await rm(output, { recursive: true, force: true });
});

const mountMarker = async (visit: (page: Page, objectTitle: string, authorName: string) => Promise<void>) => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		const objectTitle = "Harbor airport maintenance vehicle inspection station ".repeat(4).trim();
		const authorName = "Civilian airport operations inspection coordinator ".repeat(4).trim();
		const clip = { id: "clip-one", title: "Apron review", sourceId: "feed-airport", start: 0, end: 120, annotations: [{ id: "note-one", t: 35, text: "Service vehicle", status: "Unvalidated", object: "airports/airport", by: "reader" }] };
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			const font = fonts.find(([, hash]) => url.pathname === `/fonts/${hash}.woff2`);
			if (font) return route.fulfill({ contentType: "font/woff2", body: Buffer.from(await Bun.file(resolve(import.meta.dir, `../../bundles/frontend/${font[1]}.woff2`)).arrayBuffer()) });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${fontStyles}\n${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(import.meta.dir, "../../web/gotham/gotham.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { reader: { id: "reader", displayName: authorName } } } });
			if (url.pathname.includes("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: objectTitle, latitude: 51, longitude: 0 }] } });
			if (url.pathname.includes("/objects/")) return route.fulfill({ json: { data: [] } });
			if (url.pathname === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [clip] } });
			if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: clip });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player?clip=clip-one`);
		await visit(page, objectTitle, authorName);
	} finally {
		await browser.close();
	}
};

test.each([1154, 320])("saved markers and expanded observation details fit at %ipx", async (width) => {
	await mountMarker(async (page, objectTitle, authorName) => {
		const marker = page.getByRole("button", { name: "Observation: Service vehicle" });
		await marker.waitFor();
		expect(await page.evaluate(async () => {
			const faces = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 13px source-sans-pro`)));
			return faces.map((loaded) => loaded.length);
		})).toEqual([1, 1, 1]);
		expect(await marker.evaluate((el) => ({ fill: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderWidth }))).toEqual({ fill: "rgb(200, 118, 25)", border: "0px" });
		await marker.click();
		expect(await marker.getAttribute("aria-pressed")).toBe("true");
		expect(await marker.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(251, 179, 96)");
		const link = page.getByRole("button", { name: `Linked to ${objectTitle}`, exact: true });
		await page.setViewportSize({ width, height: 644 });
			const feed = page.locator(".gx-vd-feed");
			expect(await feed.evaluate((el) => {
				const { width, height } = el.getBoundingClientRect();
				return { width, height };
			})).toEqual({ width: 24, height: 24 });
			await page.locator(".gx-vd-select").click();
			const menu = page.locator(".gx-vd-source-menu");
			await menu.waitFor();
			expect(await menu.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThanOrEqual(Math.min(360, width));
			expect(await menu.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(width + 1);
			expect(await menu.locator(".bp6-menu-item-label").first().evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(width + 1);
			await page.mouse.click(width - 1, 100);
			await menu.waitFor({ state: "hidden" });
			await page.getByText(authorName, { exact: true }).waitFor();
			expect(await page.locator(".gx-vd-note-foot").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
			expect(await page.locator(".gx-vd-note-foot").evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(26);
			expect(await link.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
			expect(await link.locator(".bp6-button-text").evaluate((el) => el.scrollWidth > el.clientWidth && el.clientWidth > 0 && getComputedStyle(el).textOverflow === "ellipsis")).toBe(true);
	});
});

test("compact QC selector and object-link picker stay within viewport bounds", async () => {
	await mountMarker(async (page, objectTitle) => {
		const marker = page.getByRole("button", { name: "Observation: Service vehicle" });
		await marker.waitFor();
		await marker.click();
		const link = page.getByRole("button", { name: `Linked to ${objectTitle}`, exact: true });
		const qc = page.getByRole("button", { name: "Unvalidated", exact: true });
		expect(await qc.locator(".bp6-button-text").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		await page.setViewportSize({ width: 240, height: 644 });
		const cardRight = await page.locator(".gx-vd-note").evaluate((el) => el.getBoundingClientRect().right);
		expect(await qc.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(cardRight);
		expect(await page.locator(".gx-vd-note").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(await qc.locator(".bp6-button-text").evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis")).toBe(true);
		await qc.click();
		await page.getByRole("menuitem", { name: "Validated", exact: true }).waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Validated", exact: true }).waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 1154, height: 644 });
		await link.click();
		const picker = page.locator(".gx-vd-link");
		await picker.waitFor();
		await page.getByRole("menuitem", { name: objectTitle }).first().waitFor();
		for (const width of [240, 200]) {
			await page.setViewportSize({ width, height: 644 });
			await page.waitForFunction(() => {
				const content = document.querySelector(".gx-vd-link");
				const popup = content?.closest(".bp6-popover");
				if (!popup || !content) return false;
				const transform = getComputedStyle(popup).transform;
				const bounds = content.getBoundingClientRect();
				return (transform === "none" || transform === "matrix(1, 0, 0, 1, 0, 0)") && bounds.x >= 0 && bounds.right <= innerWidth;
			});
			const bounds = await picker.boundingBox();
			if (!bounds) throw new Error("Missing object-link picker");
			expect(bounds.x).toBeGreaterThanOrEqual(0);
			expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
		}
	});
});
