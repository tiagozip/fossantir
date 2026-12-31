import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;
const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-detail.tsx`], target: "browser" });
const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text() ?? "";
const faces = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
] as const;
const fontCss = faces.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};font-display:swap;src:url(/fonts/${hash}.woff2) format("woff2")}`).join("");
const css = fontCss + await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + await Bun.file(`${root}/web/gotham/slides.css`).text();

test("mounted Slides preserves measured row, input and footer detail", async () => {
	expect(built.success).toBe(true);
	const longTitle = "UnbrokenObjectTitle".repeat(6);
	const longProperty = "UnbrokenPropertyLabel".repeat(5);
	const longValue = "UnbrokenPropertyValue".repeat(5);
	const longHeading = "UnbrokenHeading".repeat(6);
	const longBody = "UnbrokenBody".repeat(8);
	const longRelated = "UnbrokenRelatedResourceName".repeat(8);
	const deck = {
		id: "detail-deck", title: "Outline test", slides: [
			{ id: "one", kind: "object", title: longHeading, body: longBody, template: { related: { maps: [{ rid: "ri.gotham-artifact.0-0.gaia-map.long", type: "gaia-map", name: longRelated }] } }, object: { type: "thing", pk: "example", title: longTitle, props: [[longProperty, longValue]] } },
			{ id: "two", kind: "text", title: "Mission", body: "" },
		],
	};
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		const font = faces.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "thing", displayName: "Long Display Name ".repeat(6), primaryKey: "pk", properties: {} }] });
		if (path === "/compass/api/search") return Response.json([{ result: { rid: "map-result", name: longRelated, type: "gaia-map" } }]);
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/detail-deck") return Response.json({ ...deck, updatedAt: new Date().toISOString() });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1157, height: 636 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp`);
		await page.locator(".gx-sl-picklist").waitFor();
		await page.mouse.move(0, 0);
		expect(await page.evaluate(() => {
			const paint = (selector: string) => {
				const node = document.querySelector(selector) ?? document.body;
				return { color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor };
			};
			return {
				newDeck: paint(".gx-sl-home .bp6-button:not(.bp6-minimal)"),
				picklist: paint(".gx-sl-picklist"),
				pickItem: paint(".gx-sl-picklist .bp6-menu-item"),
				pickLabel: paint(".gx-sl-picklist .bp6-menu-item-label"),
				visual: paint(".gx-sl-home .bp6-non-ideal-state-visual"),
			};
		})).toEqual({
			newDeck: { color: "rgb(28, 33, 39)", background: "rgb(255, 255, 255)" },
			picklist: { color: "rgb(28, 33, 39)", background: "rgb(255, 255, 255)" },
			pickItem: { color: "rgb(28, 33, 39)", background: "rgba(0, 0, 0, 0)" },
			pickLabel: { color: "rgb(95, 107, 124)", background: "rgba(0, 0, 0, 0)" },
			visual: { color: "rgb(95, 107, 124)", background: "rgba(0, 0, 0, 0)" },
		});
		const pickRow = page.locator(".gx-sl-picklist").getByRole("menuitem", { name: /Outline test/ });
		await page.keyboard.press("Tab");
		await pickRow.focus();
		expect(await pickRow.evaluate((node) => ({ outlineColor: getComputedStyle(node).outlineColor, outlineOffset: getComputedStyle(node).outlineOffset }))).toEqual({ outlineColor: "rgb(45, 114, 210)", outlineOffset: "-2px" });
		await pickRow.click();
		const rows = page.locator(".gx-sl-section");
		await rows.nth(1).waitFor();
		expect(await page.evaluate(async () => {
			const loaded = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 13px source-sans-pro`)));
			await document.fonts.ready;
			return loaded.map((faces) => faces.map((face) => [face.weight, face.status]));
		})).toEqual([[ ["400", "loaded"] ], [ ["600", "loaded"] ], [ ["700", "loaded"] ]]);
		expect(await rows.count()).toBe(2);
		const completion = rows.first().locator(".gx-sl-section-mark");
		expect(await completion.locator("svg").count()).toBe(1);
		expect(await completion.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(64, 72, 84)");
		const outlineName = rows.first().locator(".gx-sl-section-name");
		expect(await outlineName.getAttribute("title")).toBe(longHeading);
		expect(await page.locator(".gx-sl-thumb-name").first().getAttribute("title")).toBe(longHeading);
		const band = page.locator(".gx-sl-stage .gx-sl-band").first();
		expect(await band.getAttribute("title")).toBe("Outline test");
		const bandHeightRatio = await band.evaluate((element) => {
			const { height, width } = element.getBoundingClientRect();
			return height / width;
		});
		expect(bandHeightRatio).toBeCloseTo(0.0375, 4);
		expect(await rows.nth(1).locator(".gx-sl-section-mark svg").count()).toBe(0);
		expect(await rows.first().evaluate((element) => ({ height: element.getBoundingClientRect().height, background: getComputedStyle(element).backgroundColor, size: getComputedStyle(element).fontSize }))).toEqual({ height: 24, background: "rgb(231, 233, 238)", size: "12px" });
		expect(await page.locator("#gx-sl-f-title").evaluate((element) => ({ color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor, height: getComputedStyle(element).height, shadow: getComputedStyle(element).boxShadow }))).toEqual({ color: "rgb(28, 33, 39)", background: "rgb(255, 255, 255)", height: "27px", shadow: "rgb(224, 223, 225) 0px 2px 0px 0px inset, rgb(239, 240, 242) 0px -1px 0px 0px inset, rgb(224, 223, 225) 1px 0px 0px 0px inset, rgb(224, 223, 225) -1px 0px 0px 0px inset" });
		expect(await page.locator(".gx-sl-foot").first().innerText()).toBe("1 of 2");
		const footer = await page.locator(".gx-sl-foot").first().evaluate((element) => {
			const style = getComputedStyle(element);
			const width = element.parentElement!.getBoundingClientRect().width;
			return { color: style.color, relativeHeight: element.getBoundingClientRect().height / width };
		});
		expect(footer.color).toBe("rgb(204, 123, 41)");
		expect(footer.relativeHeight).toBeGreaterThan(0.015);
		expect(footer.relativeHeight).toBeLessThan(0.017);
		const linked = page.locator(".gx-sl-linked");
		expect(await linked.getByText(longTitle, { exact: true }).innerText()).toBe(longTitle);
		const dossier = linked.getByRole("button", { name: "Open in Dossier" });
		const cardBounds = await linked.boundingBox();
		const buttonBounds = await dossier.boundingBox();
		expect(buttonBounds!.width).toBeGreaterThanOrEqual(24);
		expect(buttonBounds!.x + buttonBounds!.width).toBeLessThan(cardBounds!.x + cardBounds!.width);
		await dossier.click({ trial: true });
		await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
		expect(await linked.evaluate((node) => {
			const style = getComputedStyle(node);
			return { shadow: style.boxShadow, outline: style.outlineWidth, offset: style.outlineOffset, visible: style.outlineColor !== style.backgroundColor };
		})).toEqual({ shadow: "none", outline: "1px", offset: "-1px", visible: true });
		await page.emulateMedia({ forcedColors: "none", colorScheme: "no-preference" });
		expect(await linked.evaluate((node) => getComputedStyle(node).outlineWidth)).toBe("0px");
		const property = page.locator(".gx-sl-stage .gx-sl-object dt");
		expect(await property.textContent()).toBe(longProperty);
		const propertyValue = page.locator(".gx-sl-stage .gx-sl-object dd");
		expect(await propertyValue.textContent()).toBe(longValue);
		expect(await propertyValue.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
		expect(await property.evaluate((label) => {
			const range = document.createRange();
			range.selectNodeContents(label);
			const valueLeft = label.nextElementSibling!.getBoundingClientRect().left;
			return Math.max(...Array.from(range.getClientRects(), (rect) => rect.right)) - valueLeft;
		})).toBeLessThan(0);
		for (const [selector, value] of [[".gx-sl-copy h2", longHeading], [".gx-sl-copy p", longBody]] as const) {
			const text = page.locator(`.gx-sl-stage ${selector}`).first();
			expect(await text.textContent()).toBe(value);
			expect(await text.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
		}
		const head = await page.locator(".gx-sl-stage .gx-sl-object-head").evaluate((node) => {
			const span = node.querySelector("span:not(.bp6-icon)")!;
			const type = node.querySelector("em")!;
			return { headRight: node.getBoundingClientRect().right, spanWidth: span.getBoundingClientRect().width, typeRight: type.getBoundingClientRect().right, typeWidth: type.getBoundingClientRect().width };
		});
		expect(head.spanWidth).toBeGreaterThan(80);
		expect(head.typeRight).toBeLessThanOrEqual(head.headRight);
		expect(await page.locator(".gx-sl-stage .gx-sl-object-head span:not(.bp6-icon)").getAttribute("title")).toBe(longTitle);
		expect(await page.locator(".gx-sl-stage .gx-sl-object-head em").getAttribute("title")).toBe("Long Display Name ".repeat(6));
		await page.mouse.move(0, 0);
		const detailStyles = await page.evaluate(() => {
			const style = (selector: string) => {
				const node = document.querySelector(selector)!;
				return { color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor };
			};
			return {
				headerLogo: { color: getComputedStyle(document.querySelector(".gx-sl-head > svg.gx-icon")!).fill, background: "" },
				headerTag: style(".gx-sl-head .bp6-tag"),
				headerMenu: style(".gx-sl-head .bp6-button.bp6-minimal"),
				headerShare: style(".gx-sl-head > button:last-of-type"),
				headerShareIcon: style(".gx-sl-head > button:last-of-type .bp6-icon"),
				label: style(".gx-sl-form .bp6-label"),
				helper: style(".gx-sl-form .bp6-form-helper-text"),
				typeTag: style(".gx-sl-meta .bp6-tag"),
				action: style(".gx-sl-template-fields .bp6-button"),
				actionIcon: style(".gx-sl-template-fields .bp6-button .bp6-icon"),
				linked: style(".gx-sl-linked"),
				linkedAction: style(".gx-sl-linked .bp6-button"),
				toolbar: style(".gx-sl-toolbar .bp6-button:not(:disabled)"),
				toolbarIcon: style(".gx-sl-toolbar .bp6-button:not(:disabled) .bp6-icon"),
				toolbarGroupBtn: style(".gx-sl-toolbar .bp6-button-group.bp6-minimal > .bp6-button:not(:disabled)"),
				toolbarDisabledIcon: { opacity: getComputedStyle(document.querySelector(".gx-sl-toolbar .bp6-button:disabled .bp6-icon") ?? document.body).opacity },
			};
		});
		expect(detailStyles).toEqual({
			headerLogo: { color: "rgb(210, 117, 210)", background: "" },
			headerTag: { color: "rgb(64, 72, 84)", background: "rgb(231, 233, 238)" },
			headerMenu: { color: "rgb(28, 33, 39)", background: "rgba(0, 0, 0, 0)" },
			headerShare: { color: "rgb(28, 33, 39)", background: "rgb(255, 255, 255)" },
			headerShareIcon: { color: "rgb(95, 107, 124)", background: "rgba(0, 0, 0, 0)" },
			label: { color: "rgb(28, 33, 39)", background: "rgba(0, 0, 0, 0)" },
			helper: { color: "rgb(64, 72, 84)", background: "rgba(0, 0, 0, 0)" },
			typeTag: { color: "rgb(64, 72, 84)", background: "rgb(231, 233, 238)" },
			action: { color: "rgb(28, 33, 39)", background: "rgba(0, 0, 0, 0)" },
			actionIcon: { color: "rgb(28, 33, 39)", background: "rgba(0, 0, 0, 0)" },
			linked: { color: "rgb(28, 33, 39)", background: "rgb(255, 255, 255)" },
			linkedAction: { color: "rgb(28, 33, 39)", background: "rgba(0, 0, 0, 0)" },
			toolbar: { color: "rgb(28, 33, 39)", background: "rgba(0, 0, 0, 0)" },
			toolbarIcon: { color: "rgb(95, 107, 124)", background: "rgba(0, 0, 0, 0)" },
			toolbarGroupBtn: { color: "rgb(28, 33, 39)", background: "rgba(0, 0, 0, 0)" },
			toolbarDisabledIcon: { opacity: "0.5" },
		});
		for (const name of ["Add related map", "Add related sheet", "Add product"]) {
			const action = page.getByRole("button", { name, exact: true });
			expect(await action.locator(".bp6-icon-plus svg").count()).toBe(1);
			expect(await action.evaluate((node) => ({ font: getComputedStyle(node).fontSize, gap: getComputedStyle(node).gap, icon: node.querySelector("svg")!.getBoundingClientRect().width, height: node.getBoundingClientRect().height, radius: getComputedStyle(node).borderRadius, shadow: getComputedStyle(node).boxShadow }))).toEqual({ font: "10px", gap: "2px", icon: 8, height: 24, radius: "3px", shadow: "rgb(215, 217, 219) 0px 0px 0px 1px, rgb(215, 217, 219) 0px 1px 2px 0px" });
		}
		for (const button of [page.getByRole("button", { name: "Hide form" }), page.getByRole("button", { name: "Add related map" }), page.getByRole("button", { name: "Open in Dossier" })]) {
			await button.hover();
			const hover = await button.evaluate((node) => ({ color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }));
			expect(hover.color).toBe("rgb(28, 33, 39)");
			expect(hover.background).toBe("rgb(231, 233, 238)");
		}
		expect(await page.locator(".gx-sl-template-fields .bp6-form-group").first().evaluate((node) => ({ margin: getComputedStyle(node).marginBottom, helper: getComputedStyle(node.querySelector(".bp6-form-helper-text")!).marginBottom, links: getComputedStyle(node.querySelector(".gx-sl-relations")!).marginBottom }))).toEqual({ margin: "24px", helper: "20px", links: "16px" });
		const relation = page.locator(".gx-sl-relations").first();
		const relatedLink = relation.getByRole("link", { name: longRelated });
		const completionTag = page.locator(".gx-sl-done");
		const tagPaint = (node: Element) => {
			const { color, backgroundColor } = getComputedStyle(node);
			return { color, backgroundColor };
		};
		expect(await relation.locator(".bp6-tag").evaluate(tagPaint)).toEqual({ color: "rgb(64, 72, 84)", backgroundColor: "rgb(231, 233, 238)" });
		expect(await relatedLink.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(24, 76, 146)");
		expect(await relation.locator(".bp6-tag-remove").evaluate((node) => getComputedStyle(node).color)).toBe("rgb(64, 72, 84)");
		await relation.locator(".bp6-tag-remove").hover();
		expect(await relation.locator(".bp6-tag-remove").evaluate((node) => getComputedStyle(node).color)).toBe("rgb(28, 33, 39)");
		await page.mouse.move(0, 0);
		expect(await completionTag.evaluate(tagPaint)).toEqual({ color: "rgb(143, 29, 37)", backgroundColor: "rgb(250, 226, 228)" });
		expect(await relatedLink.textContent()).toBe(longRelated);
		expect(await relatedLink.getAttribute("title")).toBe(longRelated);
		await relatedLink.focus();
		await page.keyboard.press("Tab");
		const relatedRemove = relation.getByRole("button", { name: `Remove ${longRelated}` });
		expect(await relatedRemove.evaluate((node) => ({ focused: document.activeElement === node, outline: getComputedStyle(node).outlineColor }))).toEqual({ focused: true, outline: "rgb(45, 114, 210)" });
		await page.keyboard.press("Shift+Tab");
		expect(await relatedLink.evaluate((node) => {
			const style = getComputedStyle(node);
			const bounds = node.getBoundingClientRect();
			const clip = node.parentElement?.getBoundingClientRect();
			const outset = Math.max(0, Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth));
			return { focused: document.activeElement === node, outline: style.outlineColor, visible: Boolean(clip && bounds.left - outset >= clip.left && bounds.right + outset <= clip.right && bounds.top - outset >= clip.top && bounds.bottom + outset <= clip.bottom), truncated: node.scrollWidth > node.clientWidth };
		})).toEqual({ focused: true, outline: "rgb(45, 114, 210)", visible: true, truncated: true });
		expect(await relation.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
		for (const width of [600, 320, 200]) {
			await page.setViewportSize({ width, height: 480 });
			expect(await page.locator(".gx-sl-head").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
			expect(await page.locator(".gx-sl-toolbar").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
			expect(await relation.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
			const remove = relation.locator(".bp6-tag-remove");
			await remove.scrollIntoViewIfNeeded();
			const removeBounds = await remove.boundingBox();
			expect(removeBounds!.x).toBeGreaterThanOrEqual(0);
			expect(removeBounds!.x + removeBounds!.width).toBeLessThanOrEqual(width);
		}
		const addMap = page.getByRole("button", { name: "Add related map" });
		await addMap.click();
		const picker = page.locator(".gx-sl-picker").last();
		await picker.waitFor();
		const result = picker.getByRole("option");
		await result.waitFor();
		expect(await result.textContent()).toContain(longRelated);
		expect(await result.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
		expect(await result.locator(".bp6-fill").getAttribute("title")).toBe(longRelated);
		const pickerBox = await picker.boundingBox();
		expect(pickerBox!.x).toBeGreaterThanOrEqual(0);
		expect(pickerBox!.x + pickerBox!.width).toBeLessThanOrEqual(200);
		expect(await picker.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
		const pickerSearch = picker.getByRole("combobox");
		await page.emulateMedia({ forcedColors: "active" });
		await pickerSearch.press("ArrowDown");
		expect(await pickerSearch.evaluate((node) => {
			const style = getComputedStyle(node);
			return { border: style.borderTopWidth, outline: style.outlineWidth, focused: node === document.activeElement, visible: style.borderTopColor !== style.backgroundColor && style.outlineColor !== style.backgroundColor };
		})).toEqual({ border: "1px", outline: "2px", focused: true, visible: true });
		await page.emulateMedia({ forcedColors: "none" });
		expect(await pickerSearch.evaluate((node) => getComputedStyle(node).borderTopWidth)).toBe("0px");
		await page.keyboard.press("Escape");
		await page.setViewportSize({ width: 1157, height: 636 });
		await rows.nth(1).click();
		expect(await page.locator(".gx-sl-frame.gx-active .gx-sl-foot, .gx-sl-stage > .gx-sl-frame:only-child .gx-sl-foot").innerText()).toBe("2 of 2");
		await page.locator("#gx-sl-f-body").fill("Summary");
		expect(await completionTag.textContent()).toBe("2/2 completed");
		expect(await completionTag.evaluate(tagPaint)).toEqual({ color: "rgb(22, 89, 54)", backgroundColor: "rgb(222, 243, 231)" });
		const editableTitle = page.locator(".gx-sl-title");
		await editableTitle.hover();
		await page.waitForFunction(() => getComputedStyle(document.querySelector(".gx-sl-title")!, "::before").boxShadow.includes("rgba(17, 20, 24, 0.15)"));
		expect(await editableTitle.evaluate((node) => {
			const style = getComputedStyle(node, "::before");
			return { inset: [style.top, style.right, style.bottom, style.left], shadow: style.boxShadow };
		})).toEqual({ inset: ["0px", "0px", "0px", "0px"], shadow: "rgba(17, 20, 24, 0.15) 0px 0px 0px 1px inset" });
		await editableTitle.click();
		await page.waitForFunction(() => getComputedStyle(document.querySelector(".gx-sl-title")!, "::before").backgroundColor === "rgb(255, 255, 255)");
		expect(await editableTitle.evaluate((node) => {
			const style = getComputedStyle(node, "::before");
			return { background: style.backgroundColor, inset: [style.top, style.right, style.bottom, style.left], shadow: style.boxShadow };
		})).toEqual({ background: "rgb(255, 255, 255)", inset: ["0px", "0px", "0px", "0px"], shadow: "rgb(45, 114, 210) 0px 0px 0px 1px inset" });
		const titleInput = editableTitle.locator("input");
		await page.emulateMedia({ forcedColors: "active" });
		expect(await editableTitle.evaluate((node) => {
			const style = getComputedStyle(node, "::before");
			const width = Number.parseFloat(style.outlineWidth);
			const offset = Number.parseFloat(style.outlineOffset);
			return { width, clearance: [style.top, style.right, style.bottom, style.left].map((edge) => Number.parseFloat(edge) - offset - width) };
		})).toEqual({ width: 2, clearance: [0, 0, 0, 0] });
		await page.emulateMedia({ forcedColors: "none" });
		await titleInput.fill("");
		expect(await titleInput.evaluate((node) => getComputedStyle(node, "::placeholder").color)).toBe("rgb(95, 107, 124)");
		await titleInput.press("Enter");
		expect(await editableTitle.locator(".bp6-editable-text-content").textContent()).toBe("Deck title");
		expect(await editableTitle.locator(".bp6-editable-text-content").evaluate((node) => getComputedStyle(node).color)).toBe("rgb(95, 107, 124)");
		await page.keyboard.press("Tab");
		const focusedButton = page.getByRole("button", { name: "Decks", exact: true });
		expect(await focusedButton.evaluate((node) => ({ focused: document.activeElement === node, outlineColor: getComputedStyle(node).outlineColor }))).toEqual({ focused: true, outlineColor: "rgb(45, 114, 210)" });
		const thumbnailsToggle = page.getByRole("button", { name: "Thumbnails", exact: true });
		await thumbnailsToggle.click();
		await page.mouse.move(0, 0);
		expect(await thumbnailsToggle.evaluate((node) => ({ pressed: node.getAttribute("aria-pressed"), color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }))).toEqual({ pressed: "true", color: "rgb(28, 33, 39)", background: "rgb(231, 233, 238)" });
		const mini = page.locator(".gx-sl-mini").first();
		expect(await mini.evaluate((node) => getComputedStyle(node).boxShadow)).toContain("rgb(211, 216, 222)");
		const forcedControls = page.locator("#gx-sl-f-title, #gx-sl-f-body, .gx-sl-template-fields .bp6-button.bp6-minimal");
		await page.emulateMedia({ forcedColors: "active" });
		expect(await mini.evaluate((node) => {
			const style = getComputedStyle(node);
			return { shadow: style.boxShadow, width: style.outlineWidth, offset: style.outlineOffset, visible: style.outlineColor !== style.backgroundColor };
		})).toEqual({ shadow: "none", width: "1px", offset: "-1px", visible: true });
		await page.evaluate(() => document.documentElement.classList.add("bp6-focus-disabled"));
		await thumbnailsToggle.focus();
		expect(await thumbnailsToggle.evaluate((node) => {
			const style = getComputedStyle(node, "::after");
			return { focused: document.activeElement === node, outlineWidth: getComputedStyle(node).outlineWidth, borderWidth: style.borderTopWidth, visible: style.borderTopColor !== getComputedStyle(node).backgroundColor };
		})).toEqual({ focused: true, outlineWidth: "0px", borderWidth: "2px", visible: true });
		await focusedButton.focus();
		expect(await thumbnailsToggle.evaluate((node) => {
			const style = getComputedStyle(node, "::after");
			return { focused: document.activeElement === node, borderWidth: style.borderTopWidth, visible: style.borderTopColor !== getComputedStyle(node).backgroundColor };
		})).toEqual({ focused: false, borderWidth: "2px", visible: true });
		await page.evaluate(() => document.documentElement.classList.remove("bp6-focus-disabled"));
		expect(await forcedControls.evaluateAll((nodes) => nodes.map((node) => {
			const style = getComputedStyle(node);
			return { width: style.borderTopWidth, style: style.borderTopStyle, visible: style.borderTopColor !== style.backgroundColor, value: node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : node.textContent };
		}))).toEqual([
			{ width: "1px", style: "solid", visible: true, value: "Mission" },
			{ width: "1px", style: "solid", visible: true, value: "Summary" },
			...(["Add related map", "Add related sheet", "Add product"].map((value) => ({ width: "1px", style: "solid", visible: true, value }))),
		]);
		await page.emulateMedia({ forcedColors: "none" });
		expect(await mini.evaluate((node) => getComputedStyle(node).outlineWidth)).toBe("0px");
		expect(await forcedControls.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).borderTopWidth))).toEqual(["0px", "0px", "0px", "0px", "0px"]);
		expect(errors).toEqual([]);
	} finally {
		await browser?.close();
		server.stop(true);
	}
});
