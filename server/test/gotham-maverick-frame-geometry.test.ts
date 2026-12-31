import { afterAll, beforeAll, expect, test } from "bun:test";
import playwright from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Awaited<ReturnType<typeof playwright.chromium.launch>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_r21_maverick_frame_geometry", {
		FOSSANTIR_PRODUCT: "gotham",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "maverick-frame-test",
	});
	cookie = (await login(server.origin, "admin", "maverick-frame-test")).cookie.split("=")[1];
	browser = await playwright.chromium.launch();
}, 900000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

const open = async (width: number, height: number) => {
	const page = await browser.newPage({ viewport: { width, height } });
	await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie, url: server.origin }]);
	await page.goto(`${server.origin}/workspace/maverick`);
	await page.locator(".gx-mv-card").first().waitFor({ timeout: 60000 });
	return page;
};

const boxes = (page: Awaited<ReturnType<typeof open>>) =>
	page.evaluate(() => {
		const rect = (selector: string) => {
			const element = document.querySelector(selector);
			if (!element) return undefined;
			const box = element.getBoundingClientRect();
			return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height), overflows: element.scrollWidth > element.clientWidth + 1 };
		};
		return { panel: rect(".gx-mv-panel"), bar: rect(".gx-mv-panel-bar"), head: rect(".gx-mv-panel-head"), context: rect(".gx-mv-context"), hud: rect(".gx-mv-hud-bar"), transport: rect(".gx-mv-transport"), strip: rect(".gx-mv-strip") };
	});

test("the frame keeps its measured geometry at the reference viewport", async () => {
	const page = await open(1280, 720);
	try {
		const frame = await boxes(page);
		expect(frame.panel).toMatchObject({ x: 0, y: 32, width: 330 });
		expect(frame.head?.height).toBe(40);
		expect(frame.bar?.height).toBe(40);
		expect(frame.context?.height).toBe(32);
		expect(frame.hud).toMatchObject({ x: 330, y: 32, height: 40 });
		expect(frame.transport?.height).toBe(40);
		expect(frame.strip?.height).toBe(92);
		expect(frame.hud?.y).toBe(frame.panel?.y);
		expect(frame.transport?.y).toBe(720 - 40 - 92);
	} finally {
		await page.close();
	}
}, 240_000);

test("no toolbar overflows horizontally in a narrow window", async () => {
	const page = await open(800, 600);
	try {
		const frame = await boxes(page);
		expect(frame.panel?.width).toBeLessThanOrEqual(280);
		expect(frame.bar?.overflows).toBe(false);
		expect(frame.transport?.overflows).toBe(false);
		expect(frame.hud?.overflows).toBe(false);
		expect(await page.getByRole("button", { name: "Actions", exact: true }).isVisible()).toBe(true);
		expect(await page.locator(".gx-mv-keys").isVisible()).toBe(false);
	} finally {
		await page.close();
	}
}, 240_000);

test("the panel toolbar menus still open inside the viewport", async () => {
	for (const [width, height] of [
		[1280, 720],
		[800, 600],
	]) {
		const page = await open(width, height);
		try {
			for (const name of ["Actions", "All images"]) {
				await page.getByRole("button", { name, exact: true }).click();
				const menu = page.locator(".bp6-menu").first();
				await menu.waitFor();
				const box = await menu.boundingBox();
				expect(box).toBeTruthy();
				expect(box?.x).toBeGreaterThanOrEqual(0);
				expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
				expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
				await page.keyboard.press("Escape");
			}
		} finally {
			await page.close();
		}
	}
}, 240_000);

test("a long object title in the stage toolbar does not push the confidence slider out", async () => {
	for (const [width, height] of [
		[1280, 720],
		[800, 600],
	]) {
		const page = await open(width, height);
		try {
			await page.evaluate(() => {
				const title = document.querySelector(".gx-mv-hud-title strong");
				if (title) title.textContent = "A very long object title that would otherwise overflow the stage toolbar in a narrow window";
			});
			const bar = page.locator(".gx-mv-hud-bar");
			const slider = page.locator(".gx-mv-slider");
			const value = page.locator(".gx-mv-hud-value");
			expect(await bar.evaluate((element) => element.scrollWidth > element.clientWidth + 1)).toBe(false);
			expect(await slider.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(0);
			expect(await value.evaluate((element) => element.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
		} finally {
			await page.close();
		}
	}
}, 240_000);

test("the image fits the canvas at every window size so no detection box is clipped", async () => {
	const page = await open(1280, 720);
	try {
		for (const [width, height] of [
			[1920, 1080],
			[1280, 720],
			[1024, 600],
			[700, 900],
			[1600, 500],
		]) {
			await page.setViewportSize({ width, height });
			await page.waitForTimeout(200);
			const fit = await page.evaluate(() => {
				const canvas = document.querySelector(".gx-mv-canvas")?.getBoundingClientRect();
				const image = document.querySelector(".gx-mv-image")?.getBoundingClientRect();
				if (!canvas || !image) return undefined;
				return { width: image.width <= canvas.width + 1, height: image.height <= canvas.height + 1, square: Math.abs(image.width - image.height) < 1 };
			});
			expect(fit).toEqual({ width: true, height: true, square: true });
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("the AI detections legend collapses to its header and opens again", async () => {
	const page = await open(800, 600);
	try {
		const legend = page.locator(".gx-mv-legend");
		const toggle = legend.getByRole("button", { name: "AI detections" });
		const open = await legend.evaluate((element) => element.getBoundingClientRect().height);
		expect(open).toBeGreaterThan(100);
		expect(await legend.getByRole("checkbox").count()).toBe(4);
		await toggle.click();
		expect(await toggle.getAttribute("aria-expanded")).toBe("false");
		expect(await legend.getByRole("checkbox").count()).toBe(0);
		expect(await legend.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(45);
		await toggle.click();
		expect(await legend.getByRole("checkbox").count()).toBe(4);
		expect(await legend.evaluate((element) => element.getBoundingClientRect().height)).toBe(open);
	} finally {
		await page.close();
	}
}, 240_000);
