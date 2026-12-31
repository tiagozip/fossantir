import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keeps the detection context label inside its panel without displacing the icon", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser bundle");
	const js = await output.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n") + (process.env.MAVERICK_DETAIL_COMPOSED_CSS ? await Bun.file(process.env.MAVERICK_DETAIL_COMPOSED_CSS).text() : "");
	const longTitle = "Civilian coastal survey station ".repeat(10);
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objects/stores")) return Response.json({ data: [{ __apiName: "stores", __primaryKey: "coast", __title: longTitle, lat: 43, lon: -70 }, { __apiName: "stores", __primaryKey: "14", __title: "Coastal station", lat: 43, lon: -70 }, { __apiName: "stores", __primaryKey: "16", __title: "Survey buoy", lat: 43, lon: -70 }, { __apiName: "stores", __primaryKey: "7", __title: "Harbor station", lat: 43, lon: -70 }, { __apiName: "stores", __primaryKey: "0", __title: "Compact station", lat: 43, lon: -70 }] });
		if (path.includes("/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		await page.locator(".gx-mv-context-pill").waitFor();
		const actionsTrigger = page.getByRole("button", { name: "Actions", exact: true });
		const triggerBounds = await actionsTrigger.boundingBox();
		if (!triggerBounds) throw new Error("Missing Actions trigger");
		expect(triggerBounds.width).toBeLessThanOrEqual(72);
		expect(triggerBounds.height).toBeGreaterThanOrEqual(24);
		expect(await actionsTrigger.locator("svg").evaluateAll((icons) => icons.map((icon) => icon.getBoundingClientRect().width))).toEqual([12, 12]);
		const pill = page.locator(".gx-mv-context-pill");
		const context = page.locator(".gx-mv-context");
		const bounds = await pill.boundingBox();
		const parent = await context.boundingBox();
		if (!bounds || !parent) throw new Error("Missing detection context");
		expect(bounds.height).toBeLessThanOrEqual(24);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(parent.x + parent.width - 12);
		expect(await context.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		expect(await pill.locator("svg").evaluate((element) => element.getBoundingClientRect().width)).toBe(12);
		expect(await pill.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(16, 107, 163)");
		const text = pill.locator("span").last();
		expect(await text.getAttribute("title")).toBe(longTitle);
		expect(await text.evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
		expect(await text.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
		expect(await context.evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
		const overlayClear = async () =>
			page.locator(".gx-mv-box-active").evaluate((element) => {
				const tag = element.querySelector(".gx-mv-box-tag")?.getBoundingClientRect();
				const caption = element.querySelector(".gx-mv-box-label")?.getBoundingClientRect();
				if (!tag || !caption) throw new Error("Missing selected overlay label");
				return caption.right <= tag.left || caption.left >= tag.right || caption.bottom <= tag.top || caption.top >= tag.bottom;
			});
		expect(await overlayClear()).toBe(true);
		const firstCard = page.locator(".gx-mv-card").first();
		await firstCard.locator(".gx-mv-card-actions").getByRole("button", { name: "Dismiss" }).click();
		await firstCard.locator(".gx-mv-card-head").click();
		expect(await overlayClear()).toBe(true);
		const rejectedTag = await page.locator(".gx-mv-box-active").evaluate((element) => {
			const tag = element.querySelector(".gx-mv-box-tag");
			if (!tag) throw new Error("Missing rejected number tag");
			return { parentOpacity: getComputedStyle(element).opacity, foreground: getComputedStyle(tag).color, background: getComputedStyle(tag).backgroundColor };
		});
		expect(rejectedTag.parentOpacity).toBe("1");
		expect(rejectedTag.foreground).toBe("rgb(17, 20, 24)");
		expect(rejectedTag.background).toBe("rgb(76, 144, 240)");
		await firstCard.getByRole("button", { name: "Reset" }).click();
		expect(await page.locator(".gx-mv-card-actions button").count()).toBe(2);
		await page.locator(".gx-mv-card-actions button").first().click({ trial: true });
		const legend = page.locator(".gx-mv-legend");
		expect(await legend.getByRole("checkbox").count()).toBe(4);
		await legend.locator("label").filter({ hasText: "Vehicle" }).click();
		expect(await legend.getByRole("checkbox", { name: /^Vehicle/ }).isChecked()).toBe(false);
		expect(await page.locator(".gx-mv-card-title").allTextContents()).not.toContain("Vehicle detection");
		await page.addStyleTag({ content: "html.bp6-dark body.bp6-dark .gx-mv-panel{width:260px}" });
		const body = page.locator(".gx-mv-card-body");
		expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		const header = page.locator(".gx-mv-card-head").first();
		expect(await header.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		const subtitle = header.locator(".gx-mv-card-sub");
		expect(await subtitle.innerText()).toMatch(/^\d+% confidence, Unreviewed$/);
		const ink = await subtitle.evaluate((element) => {
			const range = document.createRange();
			range.selectNodeContents(element);
			const badge = element.closest(".gx-mv-card-head")?.querySelector(".gx-mv-badge");
			if (!badge) throw new Error("Missing detection badge");
			const style = getComputedStyle(element);
			return { overlapsBadge: range.getBoundingClientRect().right > badge.getBoundingClientRect().left, overflow: style.overflowX, textOverflow: style.textOverflow };
		});
		expect(ink).toEqual({ overlapsBadge: true, overflow: "hidden", textOverflow: "ellipsis" });
		const chip = header.locator(".gx-mv-chip");
		expect(await chip.evaluate((element) => element.getBoundingClientRect().width)).toBe(40);
		expect(await header.locator(".gx-mv-badge").evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(20);
		expect(await header.locator("svg").evaluate((element) => element.getBoundingClientRect().width)).toBe(16);
		for (const action of await page.locator(".gx-mv-card-actions button").all()) {
			expect(await action.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(24);
			await action.click({ trial: true });
		}
		const compactCard = page.locator(".gx-mv-card.gx-on");
		const compactQcFits = async () => compactCard.locator(".gx-mv-qc").evaluate((row) => {
			const card = row.closest(".gx-mv-card")?.getBoundingClientRect();
			const bounds = row.getBoundingClientRect();
			const children = Array.from(row.children, (child) => child.getBoundingClientRect());
			if (!card) throw new Error("Missing detection card");
			return bounds.left >= card.left && bounds.right <= card.right && children.every((child, i) => child.left >= bounds.left && child.right <= bounds.right && (i === 0 || child.left >= children[i - 1].right));
		});
		expect(await compactQcFits()).toBe(true);
		await compactCard.getByRole("button", { name: "Confirm" }).click();
		await page.locator(".gx-mv-card-accepted .gx-mv-card-head").click();
		expect(await compactQcFits()).toBe(true);
		await compactCard.getByRole("button", { name: "Dismiss" }).click();
		await page.locator(".gx-mv-card-rejected .gx-mv-card-head").click();
		expect(await compactQcFits()).toBe(true);
		await compactCard.getByRole("button", { name: "Reset" }).click();
		const swatches = await legend.locator("label .gx-mv-swatch").evaluateAll((elements) => elements.map((element) => ({ width: element.getBoundingClientRect().width, radius: getComputedStyle(element).borderRadius })));
		expect(swatches).toEqual(Array.from({ length: 4 }, () => ({ width: 10, radius: "2px" })));
		const metadataFits = await body.locator("dd").evaluateAll((values) => values.map((element) => {
			const card = element.closest(".gx-mv-card");
			if (!card) throw new Error("Missing detection card");
			return element.getBoundingClientRect().right <= card.getBoundingClientRect().right;
		}));
		expect(metadataFits).toEqual([true, true, true, true, true]);
		await page.setViewportSize({ width: 1098, height: 940 });
		await legend.locator("label").filter({ hasText: "Vehicle" }).click();
		await page.locator('.gx-mv-thumb[title="Coastal station"]').click();
		await page.locator(".gx-mv-card-head").filter({ hasText: "67% confidence" }).click();
		const activeLabel = page.locator(".gx-mv-box-label");
		expect(await activeLabel.innerText()).toBe("Vehicle 67%");
		const labelBounds = await activeLabel.boundingBox();
		const imageBounds = await page.locator(".gx-mv-image").boundingBox();
		if (!labelBounds || !imageBounds) throw new Error("Missing detection label or image");
		expect(labelBounds.x + labelBounds.width).toBeLessThanOrEqual(imageBounds.x + imageBounds.width);
		const strip = page.locator(".gx-mv-strip");
		const scrollbarContrast = await strip.evaluate((element) => {
			const colors = getComputedStyle(element).scrollbarColor.match(/rgb\([^)]+\)/g);
			if (!colors || colors.length !== 2) throw new Error("Missing strip scrollbar colors");
			const luminance = (color: string) => {
				const [r, g, b] = (color.match(/\d+/g) ?? []).map((value) => {
					const channel = Number(value) / 255;
					return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
				});
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const [thumb, track] = colors.map(luminance);
			return (Math.max(thumb, track) + 0.05) / (Math.min(thumb, track) + 0.05);
		});
		expect(scrollbarContrast).toBeGreaterThanOrEqual(3);
		for (const width of [800, 600, 360]) {
			await page.setViewportSize({ width, height: 640 });
			const bounds = await strip.boundingBox();
			if (!bounds) throw new Error("Missing image strip");
			expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
			const thumbnail = await strip.locator(".gx-mv-thumb").first().boundingBox();
			if (!thumbnail) throw new Error("Missing image thumbnail");
			expect(thumbnail.width).toBe(76);
			expect(thumbnail.height).toBe(76);
			const badge = await strip.locator(".gx-mv-thumb-meta").first().boundingBox();
			if (!badge) throw new Error("Missing thumbnail badge");
			expect(badge.x + badge.width).toBeLessThanOrEqual(thumbnail.x + thumbnail.width);
			const scrollportBottom = await strip.evaluate((element) => element.getBoundingClientRect().top + element.clientHeight);
			expect(badge.y + badge.height).toBeLessThanOrEqual(scrollportBottom);
		}
		await page.setViewportSize({ width: 1098, height: 940 });
		await page.locator('.gx-mv-thumb[title="Survey buoy"]').click();
		await page.locator(".gx-mv-card-head").filter({ hasText: "66% confidence" }).click();
		const lowerLabel = await activeLabel.boundingBox();
		const lowerImage = await page.locator(".gx-mv-image").boundingBox();
		if (!lowerLabel || !lowerImage) throw new Error("Missing lower-edge caption");
		expect(lowerLabel.y + lowerLabel.height).toBeLessThanOrEqual(lowerImage.y + lowerImage.height);
		await page.locator('.gx-mv-thumb[title="Harbor station"]').click();
		const edgeOffsets = await page.locator(".gx-mv-image").evaluate((image) => {
			const edge = image.getBoundingClientRect();
			return Array.from(image.querySelectorAll(".gx-mv-box-tag"), (tag) => {
				const bounds = tag.getBoundingClientRect();
				return { x: bounds.x - edge.x, y: bounds.y - edge.y };
			});
		});
		expect(edgeOffsets).toHaveLength(5);
		for (const { x, y } of edgeOffsets) {
			expect(x).toBeGreaterThanOrEqual(0);
			expect(y).toBeGreaterThanOrEqual(0);
		}
		await page.setViewportSize({ width: 360, height: 640 });
		await page.locator('.gx-mv-thumb[title="Compact station"]').evaluate((element: HTMLElement) => element.click());
		const compactResults = await page.evaluate(async () => {
			const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
			const image = document.querySelector(".gx-mv-image");
			if (!image) throw new Error("Missing compact image");
			const bounds = image.getBoundingClientRect();
			const within = (rect: DOMRect) => rect.left >= bounds.left - 0.01 && rect.right <= bounds.right + 0.01 && rect.top >= bounds.top - 0.01 && rect.bottom <= bounds.bottom + 0.01;
			const checks = [];
			for (const head of document.querySelectorAll<HTMLElement>(".gx-mv-card-head")) {
				head.click();
				await nextFrame();
				const box = document.querySelector(".gx-mv-box-active");
				const tag = box?.querySelector(".gx-mv-box-tag")?.getBoundingClientRect();
				const label = box?.querySelector(".gx-mv-box-label")?.getBoundingClientRect();
				if (!tag || !label) throw new Error("Missing compact overlay");
				checks.push(within(tag) && within(label) && (label.right <= tag.left || label.left >= tag.right || label.bottom <= tag.top || label.top >= tag.bottom));
			}
			return checks;
		});
		expect(compactResults.length).toBeGreaterThan(1);
		expect(compactResults.every(Boolean)).toBe(true);
		await page.setViewportSize({ width: 1098, height: 940 });
		await page.locator('.gx-mv-thumb[title="Harbor station"]').click();
		const dismissed = page.locator(".gx-mv-card").first();
		await dismissed.locator(".gx-mv-card-actions").getByRole("button", { name: "Dismiss" }).click();
		await dismissed.locator(".gx-mv-card-head").click();
		const title = dismissed.locator(".gx-mv-card-title");
		const contrast = await title.evaluate((element) => {
			const card = element.closest(".gx-mv-card");
			if (!card) throw new Error("Missing detection card");
			const luminance = (color: string) => {
				const channels = color.match(/\d+/g)?.slice(0, 3).map((value) => Number(value) / 255);
				if (!channels || channels.length !== 3) throw new Error("Invalid computed color");
				const [r, g, b] = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			return (luminance(getComputedStyle(element).color) + 0.05) / (luminance(getComputedStyle(card).backgroundColor) + 0.05);
		});
		expect(contrast).toBeGreaterThanOrEqual(4.5);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
