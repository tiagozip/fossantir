import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { capToken } from "../../scripts/cap-token.cjs";

const origin = process.env.FOSSANTIR_SLIDES_ORIGIN;

test.skipIf(!origin)("slides outline uses compact numbered rows and completion markers", async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1157, height: 668 } });
		const login = await context.request.post(`${origin}/login/password`, {
			data: { username: "admin", password: "local-pass", capToken: await capToken(origin!) },
			headers: { origin: origin! },
		});
		expect(login.ok()).toBe(true);
		const product = await context.request.put(`${origin}/fossantir/api/admin/product`, { data: { product: "gotham" }, headers: { origin: origin! } });
		expect(product.ok()).toBe(true);
		const deck = await context.request.post(`${origin}/gotham/api/v1/decks`, {
			data: {
				title: "Outline test",
				slides: [
					{ id: crypto.randomUUID(), kind: "text", title: "Situation", body: "Summary" },
					{ id: crypto.randomUUID(), kind: "text", title: "Mission", body: "" },
				],
			},
			headers: { origin: origin! },
		});
		expect(deck.ok()).toBe(true);
		const { id } = await deck.json();
		const page = await context.newPage();
		await page.goto(`${origin}/workspace/slidesHomeApp?deck=${encodeURIComponent(id)}`);
		const rows = page.locator(".gx-sl-section");
		await rows.nth(1).waitFor();
		expect(await rows.count()).toBe(2);
		expect(await rows.nth(0).locator(".gx-sl-section-index").innerText()).toBe("1.");
		expect(await rows.nth(1).locator(".gx-sl-section-index").innerText()).toBe("2.");
		expect(await rows.nth(0).locator(".gx-sl-section-mark svg").count()).toBe(1);
		expect(await rows.nth(1).locator(".gx-sl-section-mark svg").count()).toBe(0);
		const metrics = await rows.nth(0).evaluate((node) => ({
			height: node.getBoundingClientRect().height,
			background: getComputedStyle(node).backgroundColor,
			fontSize: getComputedStyle(node).fontSize,
		}));
		expect(metrics.height).toBe(24);
		expect(metrics.background).toBe("rgb(231, 233, 238)");
		expect(metrics.fontSize).toBe("12px");
		const inputStyles = await page.locator("#gx-sl-f-title").evaluate((node) => ({
			background: getComputedStyle(node).backgroundColor,
			color: getComputedStyle(node).color,
			fontSize: getComputedStyle(node).fontSize,
			height: getComputedStyle(node).height,
		}));
		expect(inputStyles).toEqual({ background: "rgb(255, 255, 255)", color: "rgb(28, 33, 39)", fontSize: "12px", height: "27px" });
		const slideInk = await page.locator(".gx-sl-slide").first().evaluate((node) => ({
			band: getComputedStyle(node.querySelector(".gx-sl-band")!).backgroundColor,
			footer: getComputedStyle(node.querySelector(".gx-sl-foot")!).backgroundColor,
			footerText: getComputedStyle(node.querySelector(".gx-sl-foot")!).color,
		}));
		expect(slideInk.band).toBe("rgb(0, 0, 0)");
		expect(slideInk.footer).toBe("rgb(0, 0, 0)");
		expect(slideInk.footerText).toBe("rgb(204, 123, 41)");
		expect(await page.locator(".gx-sl-foot").first().innerText()).toBe("1 of 2");
		expect(await page.locator(".gx-sl-foot").first().evaluate((e) => getComputedStyle(e).justifyContent)).toBe("center");
		await rows.nth(1).click();
		expect(await rows.nth(1).getAttribute("class")).toContain("gx-active");
		expect(await page.locator(".gx-sl-frame.gx-active .gx-sl-foot, .gx-sl-stage > .gx-sl-frame:only-child .gx-sl-foot").innerText()).toBe("2 of 2");
	} finally {
		await browser.close();
	}
}, 240_000);
