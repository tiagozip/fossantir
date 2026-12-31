import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium, type Page } from "playwright";

const root = resolve(import.meta.dir, "../..");

let output = "";
let browser: Browser;
let appJs = "";
let appCss = "";

const openVideo = async (viewport = { width: 1154, height: 644 }, capture = false) => {
	const page = await browser.newPage({ viewport });
	await page.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		if (url.hostname !== "video.test") return route.abort();
		if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
		if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: appJs });
		if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${appCss}${capture ? "\n#root{height:calc(100% - 32px);margin-top:32px}body::before{content:'';position:absolute;inset:0 0 auto;height:32px;background:#30404d}" : ""}` });
		if (url.pathname.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: capture ? "Civilian airport apron camera" : "Civilian international airport northern apron camera ".repeat(12), latitude: 51, longitude: 0 }, { __apiName: "airports", __primaryKey: "north", name: "Northfield", latitude: 52, longitude: 1 }, { __apiName: "airports", __primaryKey: "south", name: "Southport", latitude: 50, longitude: -1 }, { __apiName: "airports", __primaryKey: "west", name: "Westbrook", latitude: 53, longitude: -2 }] } });
		if (url.pathname === "/gotham/api/v1/clips/clip-one") return route.fulfill({ json: { id: "clip-one", title: capture ? "Civilian apron inspection" : "Civilian apron inspection ".repeat(8), sourceId: "feed-airport", start: 0, end: 120, annotations: [{ id: "start", t: 0, text: "Start check" }, { id: "end", t: 120, text: "End check" }] } });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://video.test/?clip=clip-one");
	const timeline = page.getByRole("slider", { name: "Timeline" });
	await timeline.waitFor();
	await page.getByRole("button", { name: "Close clip" }).waitFor();
	return { page, timeline };
};

const closePage = (page: Page) => page.close().catch(() => {});

beforeAll(async () => {
	output = await mkdtemp(join(tmpdir(), "video-playhead-frame-"));
	const build = await Bun.build({ entrypoints: [resolve(root, "server/test/fixtures/gotham-video-flows.tsx")], outdir: output, target: "browser", format: "iife" });
	expect(build.success).toBe(true);
	appJs = await Bun.file(join(output, "gotham-video-flows.js")).text();
	appCss = `${await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(join(root, "web/gotham/gotham.css")).text()}\n${await Bun.file(join(output, "gotham-video-flows.css")).text()}`;
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	if (output) await rm(output, { recursive: true, force: true });
});

test.skipIf(!process.env.VIDEO_FRAME_CAPTURE_DIR)("capture the disconnected civilian video frame at the native viewport", async () => {
	const directory = resolve(process.env.VIDEO_FRAME_CAPTURE_DIR ?? "");
	await mkdir(directory, { recursive: true });
	const { page } = await openVideo({ width: 1154, height: 644 }, true);
	try {
		await page.getByRole("button", { name: /Observation: Start check/ }).click();
		await page.screenshot({ path: join(directory, "video-frame-clip.png") });
		await page.goto("http://video.test/");
		await page.getByRole("slider", { name: "Timeline" }).waitFor();
		await page.screenshot({ path: join(directory, "video-frame.png") });
		expect(await page.locator(".gx-vd-panel").boundingBox()).toEqual({ x: 0, y: 32, width: 280, height: 612 });
		expect(await page.locator(".gx-vd-timeline").boundingBox()).toEqual({ x: 280, y: 549, width: 874, height: 95 });
	} finally {
		await closePage(page);
	}
});

test("the mounted video playhead label stays inside its timeline at either endpoint", async () => {
	const { page, timeline } = await openVideo();
	try {
		const player = page.locator(".gx-vd-player");
		const playerBefore = await player.boundingBox();
		await page.getByRole("button", { name: "Full screen" }).click();
		await page.waitForFunction(() => document.fullscreenElement?.classList.contains("gx-vd-player"));
		expect(await player.boundingBox()).toEqual({ x: 0, y: 0, width: 1154, height: 644 });
		await page.evaluate(() => document.exitFullscreen());
		await page.waitForFunction(() => !document.fullscreenElement);
		expect(await player.boundingBox()).toEqual(playerBefore);
		for (const width of [1154, 320, 240, 200, 160]) {
			await page.setViewportSize({ width, height: 644 });
			const context = page.locator(".gx-vd-context");
			expect(await context.evaluate((element) => element.scrollHeight)).toBeLessThanOrEqual(24);
			expect(await context.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width === 1154 ? 279 : width);
			const picker = page.locator(".gx-vd-select");
			const pickerBox = await picker.boundingBox();
			const caretBox = await picker.locator(".bp6-icon").last().boundingBox();
			expect(caretBox?.x ?? -1).toBeGreaterThanOrEqual(pickerBox?.x ?? 0);
			expect((caretBox?.x ?? 0) + (caretBox?.width ?? 0)).toBeLessThanOrEqual((pickerBox?.x ?? 0) + (pickerBox?.width ?? 0));
			const heading = page.locator(".gx-vd-topbar");
			if (width <= 240) {
				const panelBox = await page.locator(".gx-vd-panel").boundingBox();
				const headingBox = await heading.boundingBox();
				expect(headingBox?.y ?? -1).toBeGreaterThanOrEqual((panelBox?.y ?? 0) + (panelBox?.height ?? 0));
				const noteHead = page.getByRole("button", { name: /Observation: Start check/ });
				await noteHead.click();
				await page.getByRole("button", { name: /Link to object/ }).click();
				expect(await page.getByPlaceholder("Find object").isVisible()).toBe(true);
				await noteHead.click();
			}
			expect(await heading.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width === 1154 ? 874 : width);
			expect(await heading.evaluate((element) => element.scrollHeight)).toBeLessThanOrEqual(32);
			const timelineBox = await timeline.boundingBox();
			for (const marker of await page.locator(".gx-vd-marker").all()) {
				const box = await marker.boundingBox();
				expect(box?.x ?? -1).toBeGreaterThanOrEqual(timelineBox?.x ?? 0);
				expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual((timelineBox?.x ?? 0) + (timelineBox?.width ?? 0));
			}
			for (const key of ["Home", "End"]) {
				await timeline.focus();
				await page.keyboard.press(key);
				const frame = await timeline.boundingBox();
				const label = await page.locator(".gx-vd-head-line span").boundingBox();
				expect(frame).not.toBeNull();
				expect(label).not.toBeNull();
				expect(label?.x ?? -1).toBeGreaterThanOrEqual(frame?.x ?? 0);
				expect((label?.x ?? 0) + (label?.width ?? 0)).toBeLessThanOrEqual((frame?.x ?? 0) + (frame?.width ?? 0));
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			}
		}
	} finally {
		await closePage(page);
	}
});

test("mounted video transport and ruler stay contained across widths and source durations", async () => {
	const { page } = await openVideo({ width: 861, height: 500 });
	try {
		for (const width of [320, 499, 500, 501, 750, 751, 800, 860, 861]) {
			await page.setViewportSize({ width, height: 500 });
			const transport = page.locator(".gx-vd-transport");
			const transportBox = await transport.boundingBox();
			const clockBox = await page.locator(".gx-vd-clock").boundingBox();
			expect(clockBox?.y ?? -1).toBeGreaterThanOrEqual(transportBox?.y ?? 0);
			expect((clockBox?.y ?? 0) + (clockBox?.height ?? 0)).toBeLessThanOrEqual((transportBox?.y ?? 0) + (transportBox?.height ?? 0));
			expect(await transport.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width <= 500 ? width : width - 280);
			expect(await page.getByRole("button", { name: "Go to start" }).isVisible()).toBe(width > 750);
			if (width <= 860) {
				expect(await page.locator(".gx-vd-archived").isVisible()).toBe(false);
				expect(await page.locator(".gx-vd-transport .gx-vd-faint").isVisible()).toBe(false);
			}
			const ticks = await page.locator(".gx-vd-tick, .gx-vd-zone").evaluateAll((elements) => elements.filter((element) => {
				const style = getComputedStyle(element);
				return style.display !== "none" && style.visibility !== "hidden";
			}).map((element) => {
				const box = element.getBoundingClientRect();
				return { left: box.left, right: box.right };
			}).sort((a, b) => a.left - b.left));
			expect(ticks.length).toBeGreaterThanOrEqual(2);
			for (let index = 1; index < ticks.length; index++) expect(ticks[index].left).toBeGreaterThanOrEqual(ticks[index - 1].right);
			expect(await page.locator(".gx-vd-ticks").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		}
		for (const source of [/Northfield/, /Southport/, /Westbrook/]) {
			await page.locator(".gx-vd-select").click();
			await page.locator(".gx-vd-source-menu").getByRole("menuitem", { name: source }).click();
			for (const width of [750, 751, 860, 861, 900, 1120, 1121, 1154]) {
				await page.setViewportSize({ width, height: 500 });
				const ticks = await page.locator(".gx-vd-tick").evaluateAll((elements) => elements.filter((element) => {
					const style = getComputedStyle(element);
					return style.display !== "none" && style.visibility !== "hidden";
				}).map((element) => element.getBoundingClientRect().toJSON()));
				for (let index = 1; index < ticks.length; index++) expect(ticks[index].left).toBeGreaterThanOrEqual(ticks[index - 1].right);
			}
		}
	} finally {
		await closePage(page);
	}
});

test("video toolbar popovers stay inside compact viewport edges", async () => {
	const { page } = await openVideo({ width: 160, height: 320 });
	try {
		for (const width of [120, 140, 160, 180, 181, 200, 320, 1154]) {
			await page.setViewportSize({ width, height: 320 });
			for (const trigger of [page.getByRole("button", { name: "Actions", exact: true }), page.locator(".gx-vd-select")]) {
				await trigger.click();
				const popup = page.locator(".gx-vd-portal .bp6-popover");
				await popup.waitFor();
				await page.waitForFunction(() => !document.querySelector(".bp6-popover-enter, .bp6-popover-enter-active, .bp6-popover-appear, .bp6-popover-appear-active"));
				const box = await popup.boundingBox();
				expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
				expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
				if (width > 180) expect(box?.width ?? 0).toBeGreaterThanOrEqual(180);
				await page.keyboard.press("Escape");
				await popup.waitFor({ state: "detached" });
			}
		}
	} finally {
		await closePage(page);
	}
});

test("mounted video keeps a visible player in short stacked mobile viewports", async () => {
	const { page, timeline } = await openVideo({ width: 320, height: 381 });
	try {
		for (const height of [240, 280, 305, 340, 380, 381]) {
			await page.setViewportSize({ width: 320, height });
			expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height);
			expect((await page.locator(".gx-vd-player").boundingBox())?.height ?? 0).toBeGreaterThan(0);
			expect((await timeline.boundingBox())?.height).toBe(95);
			const panel = page.locator(".gx-vd-panel");
			expect((await panel.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(32);
		}
		await page.setViewportSize({ width: 320, height: 180 });
		const compactStage = await page.locator(".gx-vd-stage").boundingBox();
		const compactTimeline = await timeline.boundingBox();
		expect((await page.locator(".gx-vd-player").boundingBox())?.height ?? 0).toBeGreaterThan(0);
		expect((compactTimeline?.y ?? 0) + (compactTimeline?.height ?? 0)).toBeLessThanOrEqual((compactStage?.y ?? 0) + (compactStage?.height ?? 0));
	} finally {
		await closePage(page);
	}
});
