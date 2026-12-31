import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { PNG } from "pngjs";

test("mounted Slides preserves native frame dimensions and preview selection across resizing", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const faces = [
		[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
		[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
		[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
	] as const;
	const fontCss = faces.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};font-display:swap;src:url(/fonts/${hash}.woff2) format("woff2")}`).join("");
	const css = fontCss + await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + await Bun.file(`${root}/web/gotham/slides.css`).text();
	const deck = { id: "frame-deck", title: "Frame regression with a very long operations briefing deck title that must not push controls outside the header", slides: Array.from({ length: 8 }, (_, i) => ({ id: `slide-${i}`, kind: "text", title: `Slide ${i + 1}`, body: "Summary" })) };
	let failSave = false;
	let failList = false;
	const listGate = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		const font = faces.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "Airport", displayName: "Airport", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } }] });
		if (path.endsWith("/objects/Airport")) return Response.json({ data: Array.from({ length: 12 }, (_, index) => ({ __apiName: "Airport", __primaryKey: `${index}`, name: `Regional airport ${index + 1}` })) });
		if (path === "/compass/api/search") return Response.json(Array.from({ length: 8 }, (_, index) => ({ result: { rid: `ri.gotham-artifact.0-0.gaia-map.${index}`, type: "gaia-map", name: `Regional map ${index + 1}` } })));
		if (path === "/fail-save") { failSave = true; return new Response(null, { status: 204 }); }
		if (path === "/fail-list") { failList = true; return new Response(null, { status: 204 }); }
		if (path === "/gotham/api/v1/decks") {
			if (failList) {
				await listGate.promise;
				return new Response("list failed", { status: 500 });
			}
			return Response.json({ data: [deck, ...Array.from({ length: 19 }, (_, i) => ({ ...deck, id: `extra-${i}`, title: `Briefing ${i + 1}` }))] });
		}
		if (path === "/gotham/api/v1/decks/frame-deck") return request.method === "PUT" && failSave ? new Response("save failed", { status: 500 }) : Response.json(deck);
		if (path !== "/workspace/slidesHomeApp") return new Response("not found", { status: 404 });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
		const page = await browser.newPage({ viewport: { width: 1157, height: 676 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=frame-deck`);
		await page.locator(".gx-sl-stage .gx-sl-frame").nth(7).waitFor();
		expect(await page.evaluate(async () => {
			await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 13px source-sans-pro`)));
			await document.fonts.ready;
			return [400, 600, 700].every((weight) => document.fonts.check(`${weight} 13px source-sans-pro`));
		})).toBe(true);
		expect((await page.locator(".gx-sl-sections").boundingBox())!.width).toBeCloseTo(178, 0);
		expect((await page.locator(".gx-sl-main").boundingBox())!.x).toBeCloseTo(520, 0);
		expect((await page.locator(".gx-sl-toolbar").boundingBox())?.height).toBe(41);
		expect((await page.locator(".gx-sl-stage").boundingBox())!.width).toBeCloseTo(637, 0);
		expect(await page.locator(".gx-sl-sections").evaluate((el) => ({ gutter: getComputedStyle(el).scrollbarGutter, width: getComputedStyle(el, "::-webkit-scrollbar").width, reserved: el.offsetWidth - el.clientWidth }))).toEqual({ gutter: "stable", width: "12px", reserved: 17 });
		const outlineEdge = await page.screenshot({ clip: { x: 172, y: 300, width: 6, height: 1 } });
		const edgePixels = PNG.sync.read(outlineEdge).data;
		expect([...edgePixels.subarray(0, 3)]).toEqual([246, 247, 249]);
		expect([...edgePixels.subarray(20, 23)]).toEqual([241, 242, 244]);
		expect(await page.locator(".gx-sl-form").evaluate((el) => ({ gutter: getComputedStyle(el).scrollbarGutter, width: getComputedStyle(el, "::-webkit-scrollbar").width }))).toEqual({ gutter: "stable", width: "12px" });
		expect(await page.locator(".gx-sl-stage .gx-sl-slide").first().evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
		const fields = page.getByRole("region", { name: "Slide fields" });
		const fieldsBounds = await fields.boundingBox();
		if (!fieldsBounds) throw new Error("missing slide fields bounds");
		await page.mouse.move(fieldsBounds.x + fieldsBounds.width - 15, fieldsBounds.y + 20);
		await page.mouse.down();
		await page.mouse.move(fieldsBounds.x + fieldsBounds.width - 15, fieldsBounds.y + fieldsBounds.height - 30, { steps: 12 });
		await page.mouse.up();
		expect(await fields.evaluate((el) => el.scrollTop)).toBeGreaterThan(20);
		await page.locator("#gx-sl-f-title").focus();
		expect(await fields.evaluate((el) => {
			const input = el.querySelector("input");
			if (!input) return false;
			const bounds = el.getBoundingClientRect();
			const active = input.getBoundingClientRect();
			return document.activeElement === input && active.top >= bounds.top && active.bottom <= bounds.bottom;
		})).toBe(true);
		const preview = page.getByRole("region", { name: "Slide preview" });
		expect(await preview.evaluate((el) => el.offsetWidth - el.clientWidth)).toBeLessThanOrEqual(10);
		const pageGap = await preview.locator(".gx-sl-frame").evaluateAll(([first, second]) => second.getBoundingClientRect().top - first.getBoundingClientRect().bottom);
		expect(pageGap).toBeCloseTo(16, 0);
		await page.getByRole("button", { name: "Export", exact: true }).focus();
		await page.keyboard.press("Tab");
		expect(await preview.evaluate((el) => document.activeElement === el)).toBe(true);
		expect(await preview.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
		expect(await preview.evaluate((el) => {
			const modified = new KeyboardEvent("keydown", { key: "PageDown", ctrlKey: true, bubbles: true, cancelable: true });
			el.dispatchEvent(modified);
			const descendant = new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true });
			el.querySelector("h2")?.dispatchEvent(descendant);
			return [modified.defaultPrevented, descendant.defaultPrevented];
		})).toEqual([false, false]);
		await page.keyboard.press("ArrowDown");
		expect(await preview.evaluate((el) => el.scrollTop)).toBeGreaterThan(10);
		await page.keyboard.press("Home");
		expect(await preview.evaluate((el) => el.scrollTop)).toBe(0);
		const scrollBounds = await preview.boundingBox();
		if (!scrollBounds) throw new Error("missing preview bounds");
		await page.mouse.move(scrollBounds.x + scrollBounds.width - 4, scrollBounds.y + 20);
		await page.mouse.down();
		await page.mouse.move(scrollBounds.x + scrollBounds.width - 4, scrollBounds.y + scrollBounds.height - 30, { steps: 12 });
		await page.mouse.up();
		expect(await preview.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
		await preview.focus();
		await page.keyboard.press("End");
		expect(await preview.evaluate((el) => el.scrollTop + el.clientHeight)).toBe(await preview.evaluate((el) => el.scrollHeight));
		await page.keyboard.press("Home");
		await page.keyboard.press("PageDown");
		await page.waitForFunction(() => (document.querySelector(".gx-sl-stage")?.scrollTop ?? 0) > 50);
		await page.keyboard.press("PageUp");
		expect(await preview.evaluate((el) => el.scrollTop)).toBeLessThan(2);
		await page.keyboard.press("PageDown");
		expect(await preview.evaluate((el) => el.scrollTop)).toBeGreaterThan(50);
		await page.locator(".gx-sl-section").nth(3).click();
		const waitForScrollToSettle = () => preview.evaluate((el) => new Promise<void>((resolve) => {
			let previous = el.scrollTop;
			let stableFrames = 0;
			const check = () => {
				stableFrames = el.scrollTop === previous ? stableFrames + 1 : 0;
				previous = el.scrollTop;
				if (stableFrames >= 10) return resolve();
				requestAnimationFrame(check);
			};
			requestAnimationFrame(check);
		}));
		await waitForScrollToSettle();
		const aligned = () => page.waitForFunction(() => {
			const stage = document.querySelector<HTMLElement>(".gx-sl-stage");
			const active = stage?.querySelector(".gx-sl-frame.gx-active");
			if (!stage || !active) return false;
			return Math.abs(active.getBoundingClientRect().top - stage.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(stage).paddingTop)) < 2;
		}, undefined, { timeout: 3000 });
		await aligned();
		await preview.focus();
		await page.keyboard.press("Home");
		await page.keyboard.press("Space");
		await page.waitForFunction(() => (document.querySelector(".gx-sl-stage")?.scrollTop ?? 0) > 50);
		await page.locator(".gx-sl-section").nth(4).click();
		await waitForScrollToSettle();
		await aligned();
		await preview.focus();
		await page.keyboard.press("Home");
		await page.keyboard.press("Space");
		await page.keyboard.press("Shift+Space");
		expect(await preview.evaluate((el) => el.scrollTop)).toBeLessThan(2);
		await page.locator(".gx-sl-section").nth(3).click();
		await aligned();
		await preview.focus();
		await page.keyboard.press("End");
		expect(await preview.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);
		await page.locator(".gx-sl-section").nth(3).click();
		await aligned();
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		await aligned();
		await preview.focus();
		await page.keyboard.press("End");
		expect(await preview.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);
		await page.getByRole("button", { name: "Slide 4", exact: true }).click();
		await aligned();
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		await aligned();
		for (const name of ["Hide form", "Show form", "Thumbnails", "Thumbnails"]) {
			await page.getByRole("button", { name, exact: true }).click();
			await aligned();
		}
		for (const width of [960, 800, 799, 627, 626, 600, 320, 240, 200, 1157]) {
			await page.setViewportSize({ width, height: 676 });
			await aligned();
			expect(await page.locator(".gx-sl-toolbar").evaluate((el) => {
				const bar = el.getBoundingClientRect();
				return [...el.querySelectorAll("button")].every((button) => {
					const rect = button.getBoundingClientRect();
					return rect.left >= bar.left && rect.right <= bar.right && rect.top >= bar.top && rect.bottom <= bar.bottom;
				});
			})).toBe(true);
		}
		expect(await page.locator(".gx-sl-frame.gx-active h2").textContent()).toBe("Slide 4");
		await page.getByRole("button", { name: "Present", exact: true }).click();
		await page.locator(".gx-sl-present").waitFor();
		expect(await page.locator(".gx-sl-present-frame h2").textContent()).toBe("Slide 4");
		await page.getByRole("button", { name: "Exit presentation", exact: true }).click();
		await page.locator(".gx-sl-stage").waitFor();
		await aligned();
		expect(await page.locator(".gx-sl-frame.gx-active h2").textContent()).toBe("Slide 4");
		await page.setViewportSize({ width: 320, height: 480 });
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		const lastThumbnail = page.getByRole("button", { name: "Slide 8", exact: true });
		await lastThumbnail.focus();
		expect(await lastThumbnail.evaluate((el) => {
			const rect = el.getBoundingClientRect();
			const rail = el.closest(".gx-sl-strip")!.getBoundingClientRect();
			return document.activeElement === el && rect.top >= rail.top && rect.bottom <= rail.bottom && rect.left >= rail.left && rect.right <= rail.right;
		})).toBe(true);
		await page.keyboard.press("Enter");
		expect(await page.locator(".gx-sl-frame.gx-active h2").textContent()).toBe("Slide 8");
		expect(await page.locator(".gx-sl-work").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		for (const width of [400, 399, 320, 280, 240, 200]) {
			await page.setViewportSize({ width, height: 480 });
			expect(await page.locator(".gx-sl-work").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			await page.getByRole("button", { name: "Decks", exact: true }).click({ timeout: 10000 });
			const newDeck = page.getByRole("menuitem", { name: "New deck" });
			await newDeck.waitFor();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Escape");
			await newDeck.waitFor({ state: "detached" });
			expect((await page.locator(".gx-sl-title").boundingBox())!.width).toBeGreaterThanOrEqual(80);
			await page.locator(".gx-sl-title .bp6-editable-text-content").click({ timeout: 10000 });
			await page.locator(".gx-sl-title input").waitFor();
			await page.keyboard.press("Escape");
			expect(await page.locator(".gx-sl-head").evaluate((el) => {
				const bar = el.getBoundingClientRect();
				return el.scrollWidth <= el.clientWidth && [...el.querySelectorAll("button")].every((button) => {
					const rect = button.getBoundingClientRect();
					return rect.left >= bar.left && rect.right <= bar.right;
				});
			})).toBe(true);
		}
		await page.setViewportSize({ width: 1157, height: 300 });
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		const deckMenu = page.locator(".gx-sl-decks-menu");
		await deckMenu.getByRole("menuitem", { name: "Briefing 19" }).waitFor();
		const menuBounds = await deckMenu.boundingBox();
		if (!menuBounds) throw new Error("missing deck menu bounds");
		expect(menuBounds.y).toBeGreaterThanOrEqual(0);
		expect(menuBounds.y + menuBounds.height).toBeLessThanOrEqual(300);
		await page.mouse.move(menuBounds.x + menuBounds.width / 2, menuBounds.y + menuBounds.height / 2);
		await page.mouse.wheel(0, 1000);
		await page.waitForFunction(() => {
			const menu = document.querySelector(".gx-sl-decks-menu");
			return menu && menu.scrollTop > 0 && menu.scrollTop + menu.clientHeight >= menu.scrollHeight - 1;
		});
		await page.keyboard.press("Escape");
		await deckMenu.waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await deckMenu.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		await page.keyboard.press("End");
		await page.waitForFunction(() => {
			const menu = document.querySelector(".gx-sl-decks-menu");
			return menu && menu.scrollTop + menu.clientHeight >= menu.scrollHeight - 1;
		});
		await page.keyboard.press("Escape");
		await deckMenu.waitFor({ state: "detached" });
		await page.setViewportSize({ width: 600, height: 676 });
		await page.getByRole("button", { name: "Hide form", exact: true }).click();
		const hiddenFormBounds = await page.locator(".gx-sl-work, .gx-sl-main, .gx-sl-stage").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
		expect(hiddenFormBounds[1].height).toBeCloseTo(hiddenFormBounds[0].height, 0);
		expect(hiddenFormBounds[2].height).toBeGreaterThan(hiddenFormBounds[0].height - 70);
		await page.setViewportSize({ width: 200, height: 480 });
		expect(await page.getByRole("navigation", { name: "Slide thumbnails" }).isVisible()).toBe(true);
		const narrowStage = await page.locator(".gx-sl-stage").boundingBox();
		expect(narrowStage!.width).toBeGreaterThan(50);
		expect(await page.locator(".gx-sl-work").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		await page.setViewportSize({ width: 320, height: 160 });
		expect((await page.locator(".gx-sl-stage").boundingBox())!.height).toBeGreaterThan(100);
		await page.setViewportSize({ width: 600, height: 676 });
		await page.getByRole("button", { name: "Show form", exact: true }).click();
		await page.setViewportSize({ width: 1157, height: 676 });
		await page.waitForFunction(() => {
			const stage = document.querySelector<HTMLElement>(".gx-sl-stage");
			const active = stage?.querySelector(".gx-sl-frame.gx-active");
			if (!stage || !active) return false;
			const pane = stage.getBoundingClientRect();
			const frame = active.getBoundingClientRect();
			return frame.top >= pane.top && frame.bottom <= pane.bottom && Math.abs(stage.scrollHeight - stage.clientHeight - stage.scrollTop) < 2;
		});
		for (const width of [1157, 800, 600, 320, 240, 200]) {
			await page.setViewportSize({ width, height: 160 });
			await page.getByRole("button", { name: "Thumbnails", exact: true }).focus();
			await page.getByRole("button", { name: "Export", exact: true }).focus();
			expect(await page.getByRole("button", { name: "Export", exact: true }).evaluate((el) => {
				const rect = el.getBoundingClientRect();
				return rect.top >= 0 && rect.bottom <= innerHeight;
			})).toBe(true);
		}
		await page.setViewportSize({ width: 400, height: 480 });
		await page.evaluate(() => fetch("/fail-save"));
		await page.getByRole("button", { name: "Save", exact: true }).click();
		const saveError = page.getByRole("alert").filter({ hasText: "Could not save changes." });
		await saveError.waitFor();
		for (const [width, height] of [[400, 480], [399, 480], [320, 480], [240, 480], [200, 480]]) {
			await page.setViewportSize({ width, height });
			expect(await page.locator(".gx-sl-head, .gx-sl-work").evaluateAll(([header, work]) => {
				const head = header.getBoundingClientRect();
				const area = work.getBoundingClientRect();
				return header.scrollWidth <= header.clientWidth && [...header.children].every((child) => {
					const rect = child.getBoundingClientRect();
					return rect.top >= head.top && rect.bottom <= head.bottom;
				}) && area.top >= head.bottom;
			})).toBe(true);
		}
		await page.setViewportSize({ width: 200, height: 120 });
		expect(await page.locator(".gx-sl-head, .gx-sl-work").evaluateAll(([header, work]) => {
			const bounds = header.getBoundingClientRect();
			return bounds.bottom <= 80 && work.getBoundingClientRect().height >= 40 && header.scrollHeight > header.clientHeight;
		})).toBe(true);
		await page.getByRole("button", { name: "Share", exact: true }).focus();
		expect(await page.getByRole("button", { name: "Share", exact: true }).evaluate((button) => {
			const bounds = button.getBoundingClientRect();
			return bounds.top >= 0 && bounds.bottom <= innerHeight;
		})).toBe(true);
		await page.locator("#root").evaluate((root) => {
			root.style.height = "calc(100vh - 32px)";
			root.style.marginTop = "32px";
		});
		for (const height of [120, 240, 241]) {
			await page.setViewportSize({ width: 200, height });
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			const shortDeckMenu = page.locator(".gx-sl-decks-menu");
			await shortDeckMenu.waitFor();
			expect(await shortDeckMenu.evaluate((menu) => {
				const bounds = menu.getBoundingClientRect();
				return bounds.top >= 0 && bounds.bottom <= innerHeight;
			})).toBe(true);
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			await shortDeckMenu.waitFor({ state: "detached" });
		}
		await page.locator("#root").evaluate((root) => {
			root.style.height = "100vh";
			root.style.marginTop = "0";
		});
		for (const [width, height] of [[400, 200], [399, 160]]) {
			await page.setViewportSize({ width, height });
			await page.getByRole("button", { name: "Export", exact: true }).click();
			const exportMenu = page.locator(".gx-sl-export-menu");
			await exportMenu.waitFor();
			expect(await exportMenu.evaluate((menu) => {
				const bounds = menu.getBoundingClientRect();
				return bounds.top >= 0 && bounds.bottom <= innerHeight && menu.scrollHeight > menu.clientHeight;
			})).toBe(true);
			await exportMenu.getByRole("menuitem", { name: "JSON backup" }).focus();
			expect(await exportMenu.getByRole("menuitem", { name: "JSON backup" }).evaluate((item) => {
				const bounds = item.getBoundingClientRect();
				return bounds.top >= 0 && bounds.bottom <= innerHeight;
			})).toBe(true);
			await page.keyboard.press("Escape");
			await exportMenu.waitFor({ state: "detached" });
		}
		await page.setViewportSize({ width: 400, height: 240 });
		await page.getByRole("button", { name: "Add object slide", exact: true }).click();
		await page.getByRole("combobox", { name: "Search objects" }).fill("Regional");
		const objectResults = page.getByRole("listbox").and(page.locator(".gx-sl-search-menu"));
		await objectResults.getByRole("option", { name: /Regional airport 12/ }).waitFor();
		await page.waitForFunction(() => Boolean(document.querySelector<HTMLElement>('.gx-sl-search-menu[role="listbox"]')?.style.maxHeight));
		expect(await objectResults.evaluate((menu) => {
			const bounds = menu.getBoundingClientRect();
			return bounds.top >= 0 && bounds.bottom <= innerHeight && menu.scrollHeight > menu.clientHeight;
		})).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("combobox", { name: "Search objects" }).waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Add related map", exact: true }).click();
		const resourcePicker = page.locator(".gx-sl-picker").filter({ has: page.getByText("Regional map 8", { exact: true }) });
		await resourcePicker.getByText("Regional map 8", { exact: true }).waitFor();
		expect(await resourcePicker.evaluate((picker) => {
			const bounds = picker.getBoundingClientRect();
			return bounds.top >= 0 && bounds.bottom <= innerHeight && picker.scrollHeight > picker.clientHeight;
		})).toBe(true);
		await resourcePicker.getByRole("option", { name: /Regional map 8/ }).focus();
		expect(await resourcePicker.getByRole("option", { name: /Regional map 8/ }).evaluate((item) => {
			const bounds = item.getBoundingClientRect();
			return bounds.top >= 0 && bounds.bottom <= innerHeight;
		})).toBe(true);
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp`);
		const deckPicker = page.locator(".gx-sl-picklist");
		await deckPicker.waitFor();
		for (const [width, height] of [[1157, 708], [1157, 480], [1157, 300]]) {
			await page.setViewportSize({ width, height });
			expect(await deckPicker.evaluate((menu) => menu.scrollHeight > menu.clientHeight)).toBe(true);
			if (width > 200) {
				expect(await deckPicker.evaluate((menu) => {
					const bounds = menu.getBoundingClientRect();
					return bounds.top >= 0 && bounds.bottom <= innerHeight;
				})).toBe(true);
			}
			const firstDeck = deckPicker.getByRole("menuitem").first();
			await firstDeck.focus();
			await firstDeck.scrollIntoViewIfNeeded();
			expect(await firstDeck.evaluate((item) => {
				const bounds = item.getBoundingClientRect();
				return bounds.top >= 0 && bounds.bottom <= innerHeight;
			})).toBe(true);
			await page.keyboard.press("End");
			const lastDeck = deckPicker.getByRole("menuitem", { name: "Briefing 19" });
			expect(await lastDeck.evaluate((item) => {
				const bounds = item.getBoundingClientRect();
				return document.activeElement === item && bounds.top >= 0 && bounds.bottom <= innerHeight;
			})).toBe(true);
		}
		await page.evaluate(() => fetch("/fail-list"));
		await page.setViewportSize({ width: 320, height: 120 });
		await page.reload();
		const loader = page.locator(".gx-sl-loading .bp6-spinner");
		await loader.waitFor();
		expect(await loader.evaluate((node) => {
			const bounds = node.getBoundingClientRect();
			return bounds.top >= 0 && bounds.bottom <= innerHeight;
		})).toBe(true);
		await page.setViewportSize({ width: 320, height: 160 });
		listGate.resolve();
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await retry.waitFor();
		await retry.focus();
		expect(await retry.evaluate((item) => {
			const bounds = item.getBoundingClientRect();
			return document.activeElement === item && bounds.top >= 0 && bounds.bottom <= innerHeight;
		})).toBe(true);
		expect(errors).toEqual([]);
	} finally {
		listGate.resolve();
		await browser?.close();
		server.stop(true);
	}
});

test("mounted Slides keeps a single-row 41px toolbar at 1157px and scrolls short-viewport context menus", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const faces = [
		[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
		[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
		[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
	] as const;
	const fontCss = faces.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};font-display:swap;src:url(/fonts/${hash}.woff2) format("woff2")}`).join("");
	const css = fontCss + await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + await Bun.file(`${root}/web/gotham/slides.css`).text();
	const deck = { id: "ctx-deck", title: "Regional briefing", slides: [{ id: "s1", kind: "text", title: "Regional overview", body: "Summary" }, { id: "s2", kind: "text", title: "Context", body: "Timeline" }] };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		const font = faces.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/ctx-deck") return Response.json(deck);
		if (path === "/gotham/api/v1/decks/missing") return new Response("not found", { status: 404 });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
		const page = await browser.newPage({ viewport: { width: 1157, height: 676 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=ctx-deck`);
		await page.locator(".gx-sl-toolbar").waitFor();
		await page.evaluate(async () => {
			await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 13px source-sans-pro`)));
			await document.fonts.ready;
		});
		const toolbar = await page.locator(".gx-sl-toolbar").evaluate((el) => {
			const bar = el.getBoundingClientRect();
			const buttons = [...el.querySelectorAll("button")].map((button) => button.getBoundingClientRect());
			const spacer = el.querySelector<HTMLElement>(".gx-sl-spacer")?.getBoundingClientRect();
			return {
				height: bar.height,
				singleRow: buttons.every((rect) => Math.abs(rect.top - buttons[0].top) <= 1 && rect.left >= bar.left && rect.right <= bar.right),
				spacerWidth: spacer?.width ?? 0,
			};
		});
		expect(toolbar.height).toBe(41);
		expect(toolbar.singleRow).toBe(true);
		expect(toolbar.spacerWidth).toBeGreaterThan(0);
		const contextMenu = page.locator(".gx-sl-context-menu .bp6-menu");
		for (const width of [400, 200]) {
			await page.setViewportSize({ width, height: 120 });
			await page.locator(".gx-sl-section").first().click({ button: "right" });
			await contextMenu.waitFor();
			const menuBounds = await contextMenu.evaluate((menu) => {
				const { left, right, top, bottom } = menu.getBoundingClientRect();
				return { left, right, top, bottom, scrollHeight: menu.scrollHeight, clientHeight: menu.clientHeight };
			});
			expect(menuBounds.left).toBeGreaterThanOrEqual(0);
			expect(menuBounds.right).toBeLessThanOrEqual(width);
			expect(menuBounds.top).toBeGreaterThanOrEqual(0);
			expect(menuBounds.bottom).toBeLessThanOrEqual(120);
			expect(menuBounds.scrollHeight).toBeGreaterThan(menuBounds.clientHeight);
			const deleteItem = contextMenu.getByRole("menuitem", { name: "Delete slide" });
			await deleteItem.focus();
			expect(await deleteItem.evaluate((item) => {
				const rect = item.getBoundingClientRect();
				return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
			})).toBe(true);
			await page.keyboard.press("Escape");
			await contextMenu.waitFor({ state: "detached" });
		}
		await page.getByRole("button", { name: "Export", exact: true }).click();
		const shortExportMenu = page.locator(".gx-sl-export-menu");
		const firstExport = shortExportMenu.getByRole("menuitem").first();
		await firstExport.waitFor();
		await firstExport.focus();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowUp");
		const focusRing = await firstExport.evaluate((item) => {
			const style = getComputedStyle(item);
			const outset = Math.max(0, Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset));
			const menu = item.closest(".gx-sl-export-menu");
			return {
				visible: item.matches(":focus-visible") && style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0,
				topClearance: menu ? item.getBoundingClientRect().top - outset - menu.getBoundingClientRect().top : -1,
			};
		});
		expect(focusRing.visible).toBe(true);
		expect(focusRing.topClearance).toBeGreaterThanOrEqual(0);
		await page.keyboard.press("Escape");
		await shortExportMenu.waitFor({ state: "detached" });
		await page.setViewportSize({ width: 1157, height: 676 });
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await page.evaluate(() => {
			const slide = getComputedStyle(document.querySelector(".gx-sl-stage .gx-sl-slide")!);
			const stage = getComputedStyle(document.querySelector(".gx-sl-stage")!);
			const form = getComputedStyle(document.querySelector(".gx-sl-form")!);
			const workBefore = getComputedStyle(document.querySelector(".gx-sl-work")!, "::before");
			const divider = getComputedStyle(document.querySelector(".gx-sl-divider")!);
			return {
				slideBorderWidth: slide.borderTopWidth,
				slideBorderDifferentFromBg: slide.borderTopColor !== stage.backgroundColor,
				formGutterMatchesCanvas: form.borderRightColor === stage.backgroundColor,
				separatorBorderWidth: workBefore.borderTopWidth,
				dividerBorderWidth: divider.borderLeftWidth,
			};
		});
		expect(forced).toEqual({
			slideBorderWidth: "1px",
			slideBorderDifferentFromBg: true,
			formGutterMatchesCanvas: true,
			separatorBorderWidth: "1px",
			dividerBorderWidth: "1px",
		});
		const forcedOutline = (await page.locator(".gx-sl-sections").boundingBox())!;
		const forcedEdge = PNG.sync.read(await page.screenshot({ clip: { x: forcedOutline.x + forcedOutline.width - 5, y: forcedOutline.y + 300, width: 5, height: 1 } })).data;
		const forcedCanvas = await page.locator(".gx-sl-sections").evaluate((el) => getComputedStyle(el).backgroundColor);
		const forcedPixel = (x: number) => `rgb(${forcedEdge[x * 4]}, ${forcedEdge[x * 4 + 1]}, ${forcedEdge[x * 4 + 2]})`;
		expect(forcedPixel(0)).toBe(forcedCanvas);
		expect(forcedPixel(3)).toBe(forcedCanvas);
		expect(forcedPixel(4)).not.toBe(forcedCanvas);
		expect([0, 1, 2].reduce((sum, k) => sum + Math.abs(forcedEdge[16 + k] - forcedEdge[k]), 0)).toBeGreaterThan(300);
		expect((await page.locator(".gx-sl-sections").boundingBox())!.width).toBeCloseTo(178, 0);
		await page.getByRole("button", { name: "Export", exact: true }).click();
		const forcedExportMenu = page.locator(".gx-sl-export-menu");
		await forcedExportMenu.waitFor();
		expect(await forcedExportMenu.evaluate((menu) => getComputedStyle(menu).borderTopWidth)).toBe("1px");
		await page.keyboard.press("Escape");
		await forcedExportMenu.waitFor({ state: "detached" });
		await page.emulateMedia({ forcedColors: "none" });
		await page.setViewportSize({ width: 200, height: 120 });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=missing`);
		await page.getByRole("button", { name: "Retry opening deck", exact: true }).waitFor();
		await page.locator(".gx-sl-home:not(.gx-sl-loading)").waitFor();
		const failedLinkHome = await page.locator(".gx-sl-home:not(.gx-sl-loading)").evaluate((home) => {
			const rect = home.getBoundingClientRect();
			return { height: rect.height, bottom: rect.bottom, innerHeight };
		});
		expect(failedLinkHome.height).toBeGreaterThanOrEqual(40);
		expect(failedLinkHome.bottom).toBeLessThanOrEqual(failedLinkHome.innerHeight);
		expect(errors).toEqual([]);
	} finally {
		await browser?.close();
		server.stop(true);
	}
});
