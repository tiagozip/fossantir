import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Slides presentation keeps the slide and controls inside compact viewports", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()
		+ await Bun.file(`${root}/web/gotham/gotham.css`).text()
		+ await Bun.file(`${root}/web/gotham/slides.css`).text();
	const server = Bun.serve({
		port: 0,
		fetch() {
			return new Response(`<html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-sl"><div class="gx-sl-present"><div class="gx-sl-present-frame"><div class="gx-sl-slide"></div></div><div class="gx-sl-present-bar"><button class="bp6-button" aria-label="Previous slide">‹</button><span>10 / 10</span><button class="bp6-button" aria-label="Next slide">›</button><button class="bp6-button" aria-label="Exit presentation">×</button></div></div></div></body></html>`, { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const [width, height] of [[400, 200], [200, 400], [200, 120], [160, 900], [160, 96], [120, 80]]) {
			await page.setViewportSize({ width, height });
			await page.goto(`http://127.0.0.1:${server.port}`);
			expect(await page.locator(".gx-sl-present-bar > span").evaluate((counter) => getComputedStyle(counter).color)).toBe("rgb(171, 179, 191)");
			await page.getByRole("button", { name: "Exit presentation" }).focus();
			const geometry = await page.locator(".gx-sl-present").evaluate((root) => {
				const bounds = root.getBoundingClientRect();
				const bar = root.querySelector(".gx-sl-present-bar");
				const children = [...root.children].map((child) => child.getBoundingClientRect());
				const slide = root.querySelector(".gx-sl-slide")?.getBoundingClientRect();
				const focused = document.activeElement?.getBoundingClientRect();
				const focusStyle = document.activeElement ? getComputedStyle(document.activeElement) : undefined;
				const focusClearance = focusStyle ? Number.parseFloat(focusStyle.outlineWidth) + Number.parseFloat(focusStyle.outlineOffset) : 0;
				const barBounds = bar?.getBoundingClientRect();
				return {
					contained: root.scrollWidth <= root.clientWidth
						&& root.scrollHeight <= root.clientHeight
						&& children[0].height >= 24
						&& children.every((child) => child.left >= bounds.left && child.right <= bounds.right && child.top >= bounds.top && child.bottom <= bounds.bottom)
						&& Boolean(slide && slide.left >= children[0].left && slide.right <= children[0].right && slide.top >= children[0].top && slide.bottom <= children[0].bottom)
						&& Boolean(focused && focused.left >= bounds.left && focused.right <= bounds.right && focused.top >= bounds.top && focused.bottom <= bounds.bottom)
						&& Boolean(focused && barBounds && focused.left - focusClearance >= barBounds.left && focused.right + focusClearance <= barBounds.right && focused.top - focusClearance >= barBounds.top && focused.bottom + focusClearance <= barBounds.bottom),
					root: { width: bounds.width, height: bounds.height, scrollWidth: root.scrollWidth, scrollHeight: root.scrollHeight },
					children: children.map(({ left, right, top, bottom, width: childWidth, height: childHeight }) => ({ left, right, top, bottom, width: childWidth, height: childHeight })),
				};
			});
			expect(geometry.contained, `${width}x${height}: ${JSON.stringify(geometry)}`).toBe(true);
		}
		await page.emulateMedia({ forcedColors: "active" });
		await page.setViewportSize({ width: 120, height: 80 });
		await page.goto(`http://127.0.0.1:${server.port}`);
		expect(await page.locator(".gx-sl-present-bar > span").evaluate((counter) => getComputedStyle(counter).color)).toBe("rgb(0, 0, 0)");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
