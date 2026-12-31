import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("disabled Slides tooltip discards pending hover opening before re-enable", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-tooltip.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = (await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${import.meta.dir}/../../web/gotham/slides-tooltip.css`).text());
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		return new Response('<html><head><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const listeners = new Set<EventListenerOrEventListenerObject>();
			const add = document.addEventListener.bind(document);
			const remove = document.removeEventListener.bind(document);
			document.addEventListener = (type, listener, options) => {
				if (type === "keydown" && listener && (options === true || (typeof options === "object" && options.capture))) listeners.add(listener);
				add(type, listener, options);
			};
			document.removeEventListener = (type, listener, options) => {
				if (type === "keydown" && listener && (options === true || (typeof options === "object" && options.capture))) listeners.delete(listener);
				remove(type, listener, options);
			};
			Object.defineProperty(window, "slideKeyListeners", { get: () => listeners.size });
		});
		await page.clock.install();
		await page.goto(`http://localhost:${server.port}`);
		const move = page.getByRole("button", { name: "Move", exact: true });
		const toggle = page.getByRole("button", { name: "Toggle disabled", exact: true });
		await move.waitFor();
		await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 60_000));
		const listenerCount = () => page.evaluate(() => Reflect.get(window, "slideKeyListeners") as number);
		const closedListeners = await listenerCount();
		await move.hover();
		await page.clock.runFor(600);
		expect(await page.locator(".bp6-tooltip").count()).toBe(1);
		await page.mouse.move(600, 400);
		await page.clock.runFor(600);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		await move.hover();
		await toggle.evaluate((node) => (node as HTMLButtonElement).click());
		expect(await move.isDisabled()).toBe(true);
		await page.clock.runFor(600);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		expect(await page.evaluate(() => {
			const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
			let reached = false;
			window.addEventListener("keydown", () => { reached = true; }, { once: true });
			document.dispatchEvent(event);
			return { reached, prevented: event.defaultPrevented };
		})).toEqual({ reached: true, prevented: false });
		await toggle.evaluate((node) => (node as HTMLButtonElement).click());
		expect(await move.isEnabled()).toBe(true);
		await page.clock.runFor(600);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		await page.mouse.move(600, 400);
		await move.hover();
		await toggle.evaluate((node) => (node as HTMLButtonElement).click());
		expect(await move.isDisabled()).toBe(true);
		await toggle.evaluate((node) => (node as HTMLButtonElement).click());
		expect(await move.isEnabled()).toBe(true);
		await page.clock.runFor(600);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		await page.mouse.move(600, 400);
		await move.hover();
		await page.clock.runFor(600);
		expect(await page.locator(".bp6-tooltip").count()).toBe(1);
		expect(await listenerCount()).toBeGreaterThan(closedListeners);
		expect(await page.locator(".bp6-tooltip").evaluate((tooltip) => {
			const rect = tooltip.getBoundingClientRect();
			const target = document.createElement("button");
			target.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;z-index:1`;
			document.body.append(target);
			const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
			target.remove();
			return hit === target;
		})).toBe(true);
		await toggle.evaluate((node) => (node as HTMLButtonElement).click());
		await page.clock.runFor(600);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		expect(await listenerCount()).toBe(closedListeners);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
