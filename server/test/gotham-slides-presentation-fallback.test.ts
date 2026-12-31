import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Slides traps keyboard focus in presentation when fullscreen is denied", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const css = await build.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }, { id: "s2", kind: "text", title: "Next", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	const server = Bun.serve({
		port: 0,
		fetch(req) {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
			if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><button>Background before</button><div id="root"></div><button>Background after</button><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	try {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.addInitScript(() => {
				Element.prototype.requestFullscreen = async function () {
					this.setAttribute("data-fullscreen-denied", "");
					throw new DOMException("Fullscreen denied", "NotAllowedError");
				};
			});
			await page.goto(`http://127.0.0.1:${server.port}/?deck=deck-a`);
			const present = page.getByRole("button", { name: "Present", exact: true });
			await present.focus();
			await page.keyboard.press("Enter");
			const presentation = page.locator(".gx-sl-present[data-fullscreen-denied]");
			await presentation.waitFor();
			expect(await presentation.evaluate((root) => document.activeElement === root && !document.fullscreenElement)).toBe(true);
			const composing = await presentation.evaluate((root) => [
				{ key: "Tab", keyCode: 229 },
				{ key: "Escape", keyCode: 229 },
				{ key: "Tab", isComposing: true },
				{ key: "Escape", isComposing: true },
			].map((init) => root.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }))));
			expect(composing).toEqual([true, true, true, true]);
			expect(await presentation.evaluate((root) => document.activeElement === root)).toBe(true);

			for (const label of ["Next slide", "Exit presentation"]) {
				const button = page.getByRole("button", { name: label, exact: true });
				await button.focus();
				await button.evaluate((element) => {
					for (const init of [{ key: "Enter", isComposing: true }, { key: " ", keyCode: 229 }]) {
						for (const type of ["keydown", "keyup"]) element.dispatchEvent(new KeyboardEvent(type, { ...init, bubbles: true, cancelable: true }));
					}
				});
				expect(await presentation.count()).toBe(1);
				expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("1 / 2");
			}
			await page.getByRole("button", { name: "Next slide", exact: true }).focus();
			await page.keyboard.press("Enter");
			expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("2 / 2");
			const previous = page.getByRole("button", { name: "Previous slide", exact: true });
			await previous.focus();
			await previous.evaluate((element) => {
				for (const type of ["keydown", "keyup"]) element.dispatchEvent(new KeyboardEvent(type, { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
			});
			expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("2 / 2");
			await page.keyboard.press("Space");
			expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("1 / 2");
			const exit = page.getByRole("button", { name: "Exit presentation", exact: true });
			await exit.focus();
			for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
				await exit.evaluate((element, init) => {
					element.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
					element.dispatchEvent(new KeyboardEvent("keydown", { key: "Process", ...init, bubbles: true, cancelable: true }));
					element.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true, cancelable: true }));
				}, composing);
				expect(await presentation.count()).toBe(1);
				expect(await exit.evaluate((element) => ({ active: element.classList.contains("bp6-active"), focused: document.activeElement === element }))).toEqual({ active: false, focused: true });
			}
			await exit.evaluate((element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })));
			expect(await exit.evaluate((element) => element.classList.contains("bp6-active"))).toBe(true);
			await exit.evaluate((element) => element.dispatchEvent(new KeyboardEvent("keyup", { key: " ", keyCode: 229, bubbles: true, cancelable: true })));
			expect(await exit.evaluate((element) => ({ active: element.classList.contains("bp6-active"), focused: document.activeElement === element }))).toEqual({ active: false, focused: true });
			expect(await presentation.count()).toBe(1);
			await exit.evaluate((element) => {
				for (const init of [{ type: "keydown" }, { type: "keydown", isComposing: true }, { type: "keyup" }]) {
					element.dispatchEvent(new KeyboardEvent(init.type, { key: "Enter", bubbles: true, cancelable: true, isComposing: init.isComposing }));
				}
			});
			expect(await presentation.count()).toBe(1);
			await presentation.focus();

			for (const [key, label] of [
				["Tab", "Next slide"],
				["Tab", "Exit presentation"],
				["Tab", "Next slide"],
				["Shift+Tab", "Exit presentation"],
				["Shift+Tab", "Next slide"],
			]) {
				await page.keyboard.press(key);
				expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent), key).toBe(label);
			}

			await page.keyboard.press("Escape");
			await presentation.waitFor({ state: "detached" });
			await page.waitForFunction(() => document.activeElement?.textContent === "Present");
			expect(await present.evaluate((button) => document.activeElement === button)).toBe(true);
		} finally {
			await browser.close();
		}
	} finally {
		server.stop(true);
	}
});
