import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { capToken } from "../../scripts/cap-token.cjs";

test("drag keeps selected slide and presentation keys preserve button activation", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const css = await build.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: ["Overview", "Supplies", "Next steps"].map((title, i) => ({ id: `s${i}`, kind: "text", title, body: "Briefing notes" })), updatedAt: "2026-01-01T00:00:00Z" };
	const otherDeck = { ...deck, id: "deck-b", title: "Second briefing", slides: deck.slides.map((slide) => ({ ...slide })) };
	let otherWrites = 0;
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck, otherDeck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-b") {
			if (req.method === "PUT") { otherWrites++; Object.assign(otherDeck, await req.json()); }
			return Response.json(otherDeck);
		}
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") Object.assign(deck, await req.json());
			return Response.json(deck);
		}
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		await page.goto(`http://127.0.0.1:${server.port}/?deck=deck-a`);
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		const transfer = await page.evaluateHandle(() => new DataTransfer());
		await page.getByRole("button", { name: "Slide 1", exact: true }).dispatchEvent("dragstart", { dataTransfer: transfer });
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Second briefing", exact: true }).click();
		await page.getByRole("button", { name: "Slide 3", exact: true }).dispatchEvent("drop", { dataTransfer: transfer });
		expect(await page.getByRole("button", { name: "Slide 1", exact: true }).innerText()).toContain("Overview");
		expect(otherWrites).toBe(0);
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Harbor briefing", exact: true }).click();
		await transfer.dispose();
		const movedTransfer = await page.evaluateHandle(() => new DataTransfer());
		await page.getByRole("button", { name: "Slide 1", exact: true }).dispatchEvent("dragstart", { dataTransfer: movedTransfer });
		await page.getByRole("button", { name: "Move slide down", exact: true }).click();
		await page.getByRole("button", { name: "Slide 3", exact: true }).dispatchEvent("drop", { dataTransfer: movedTransfer });
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(deck.slides.map((slide) => slide.title)).toEqual(["Supplies", "Next steps", "Overview"]);
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Overview");
		await page.getByRole("button", { name: "Move slide up", exact: true }).click();
		await page.getByRole("button", { name: "Move slide up", exact: true }).click();
		await movedTransfer.dispose();
		await page.getByRole("button", { name: "Slide 1", exact: true }).dragTo(page.getByRole("button", { name: "Slide 3", exact: true }));
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Overview");
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(deck.slides.map((slide) => slide.title)).toEqual(["Supplies", "Next steps", "Overview"]);
		await page.getByRole("button", { name: "Present", exact: true }).click();
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-sl-present") && Boolean(document.fullscreenElement));
		await page.getByRole("button", { name: "Previous slide" }).focus();
		await page.keyboard.press("Space");
		expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("2 / 3");
		await page.keyboard.press("Home");
		expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("1 / 3");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Next slide");
		const ignored = await page.locator(".gx-sl-present").evaluate((root) => [
			{ key: "PageDown", ctrlKey: true }, { key: "ArrowRight", metaKey: true }, { key: "ArrowRight", altKey: true }, { key: "Enter", isComposing: true },
			{ key: "Enter", keyCode: 229 }, { key: "Tab", keyCode: 229 }, { key: "Escape", keyCode: 229 },
		].map((init) => root.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }))));
		expect(ignored).toEqual([true, true, true, true, true, true, true]);
		expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("1 / 3");
		await page.keyboard.press("PageDown");
		expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("2 / 3");
		await page.keyboard.press("Space");
		expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("3 / 3");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Previous slide");
		await page.keyboard.press("Home");
		await page.keyboard.press("End");
		expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("3 / 3");
		await page.getByRole("button", { name: "Previous slide" }).focus();
		await page.keyboard.press("Space");
		expect(await page.locator(".gx-sl-present-bar").innerText()).toContain("2 / 3");
		await page.evaluate(() => {
			document.addEventListener("fullscreenchange", () => {
				if (!document.fullscreenElement) (window as typeof window & { nativeFullscreenExited?: boolean }).nativeFullscreenExited = true;
			});
		});
		await page.getByRole("button", { name: "Exit presentation" }).focus();
		await page.keyboard.press("Enter");
		await page.locator("#gx-sl-f-title").waitFor();
		expect(await page.locator(".gx-sl-present").count()).toBe(0);
		await page.waitForFunction(() => document.activeElement?.textContent === "Present");
		expect(await page.getByRole("button", { name: "Present", exact: true }).evaluate((button) => button === document.activeElement)).toBe(true);
		await page.waitForFunction(() => document.fullscreenElement === null && Boolean((window as typeof window & { nativeFullscreenExited?: boolean }).nativeFullscreenExited));
		await page.evaluate(() => {
			const state = window as typeof window & { fullscreenRequests: Array<{ activate: () => void; finish: () => void }>; fullscreenExitCount?: number };
			state.fullscreenRequests = [];
			let fullscreen: Element | null = null;
			Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreen });
			Element.prototype.requestFullscreen = function () {
				return new Promise<void>((resolve) => {
					state.fullscreenRequests.push({ activate: () => { fullscreen = this; }, finish: resolve });
				});
			};
			document.exitFullscreen = async () => { fullscreen = null; state.fullscreenExitCount = (state.fullscreenExitCount ?? 0) + 1; };
		});
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-sl-present") && (window as typeof window & { fullscreenRequests: unknown[] }).fullscreenRequests.length === 1);
		await page.keyboard.press("Escape");
		await page.locator("#gx-sl-f-title").waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent === "Present");
		await page.evaluate(() => {
			const request = (window as typeof window & { fullscreenRequests: Array<{ activate: () => void; finish: () => void }> }).fullscreenRequests[0];
			request.activate();
			request.finish();
		});
		await page.waitForFunction(() => document.fullscreenElement === null);
		expect(await page.evaluate(() => (window as typeof window & { fullscreenExitCount?: number }).fullscreenExitCount)).toBe(1);
		expect(await page.getByRole("button", { name: "Present", exact: true }).evaluate((button) => document.activeElement === button)).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => (window as typeof window & { fullscreenRequests: unknown[] }).fullscreenRequests.length === 2);
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => document.activeElement?.textContent === "Present");
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => (window as typeof window & { fullscreenRequests: unknown[] }).fullscreenRequests.length === 3);
		await page.evaluate(() => document.dispatchEvent(new Event("fullscreenchange")));
		expect(await page.locator(".gx-sl-present").count()).toBe(1);
		expect(await page.evaluate(async () => {
			const { fullscreenRequests: requests } = window as typeof window & { fullscreenRequests: Array<{ activate: () => void; finish: () => void }> };
			requests[2].activate();
			requests[2].finish();
			requests[1].finish();
			await Promise.resolve();
			return document.fullscreenElement === document.querySelector(".gx-sl-present");
		})).toBe(true);
		expect(await page.evaluate(() => (window as typeof window & { fullscreenExitCount?: number }).fullscreenExitCount)).toBe(1);
		await page.evaluate(async () => { await document.exitFullscreen(); document.dispatchEvent(new Event("fullscreenchange")); });
		await page.waitForFunction(() => document.activeElement?.textContent === "Present");
		expect(await page.locator(".gx-sl-present").count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});

const origin = process.env.FOSSANTIR_SLIDES_ORIGIN;

test.skipIf(!origin)("presentation restores keyboard focus against persisted decks", async () => {
	const browser = await chromium.launch();
	const page = await browser.newPage();
	let deckId: string | undefined;
	try {
		const login = await page.request.post(`${origin}/login/password`, {
			headers: { origin: origin! },
			data: { capToken: await capToken(origin!), username: process.env.FOSSANTIR_ADMIN_USERNAME, password: process.env.FOSSANTIR_ADMIN_PASSWORD },
		});
		expect(login.ok()).toBe(true);
		await page.goto(`${origin}/workspace/slidesHomeApp`);
		await page.getByRole("button", { name: "New deck", exact: true }).click();
		await page.locator("#gx-sl-f-title").fill("Civilian briefing");
		deckId = new URL(page.url()).searchParams.get("deck")!;
		expect(deckId).toBeTruthy();
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		const stored = await page.request.get(`${origin}/gotham/api/v1/decks/${deckId}`);
		expect((await stored.json()).slides[0].title).toBe("Civilian briefing");
		await page.getByRole("button", { name: "Present", exact: true }).click();
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-sl-present"));
		await page.waitForFunction(() => Boolean(document.fullscreenElement));
		expect(await page.locator(".gx-sl-present h2").innerText()).toBe("Civilian briefing");
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Present", exact: true }).waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent === "Present" && !document.fullscreenElement);
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Civilian briefing");
	} finally {
		if (deckId) await page.request.delete(`${origin}/gotham/api/v1/decks/${deckId}`, { headers: { origin: origin! } });
		await browser.close();
	}
});
