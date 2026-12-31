import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { capToken } from "../../scripts/cap-token.cjs";

const origin = process.env.FOSSANTIR_SLIDES_ORIGIN;

test.skipIf(!origin)("Slides keeps the full preview width until thumbnails are requested", async () => {
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	const page = await browser.newPage({ viewport: { width: 1157, height: 708 } });
	let deckId: string | null = null;
	try {
		const login = await page.request.post(`${origin}/login/password`, {
			headers: { origin: origin! },
			data: {
				capToken: await capToken(origin!),
				username: process.env.FOSSANTIR_ADMIN_USERNAME,
				password: process.env.FOSSANTIR_ADMIN_PASSWORD,
			},
		});
		expect(login.ok()).toBe(true);
		await page.goto(`${origin}/workspace/slidesHomeApp`);
		await page.getByRole("button", { name: "New deck", exact: true }).click();
		await page.locator(".gx-sl-work").waitFor();
		deckId = new URL(page.url()).searchParams.get("deck");
		expect(deckId).toBeTruthy();
		const sections = await page.locator(".gx-sl-sections").boundingBox();
		const main = await page.locator(".gx-sl-main").boundingBox();
		const toolbar = await page.locator(".gx-sl-toolbar").boundingBox();
		const stage = await page.locator(".gx-sl-stage").boundingBox();
		expect(sections!.width).toBeCloseTo(178, 0);
		expect(main!.x).toBeCloseTo(520, 0);
		expect(main!.width).toBeCloseTo(637, 0);
		expect(toolbar?.height).toBe(41);
		expect(stage!.width).toBeCloseTo(main!.width, 0);
		expect(await page.getByRole("navigation", { name: "Slide thumbnails" }).count()).toBe(0);
		expect(await page.locator(".gx-sl-form").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(246, 247, 249)");
		expect(await page.locator(".gx-sl-sections").evaluate((el) => getComputedStyle(el).borderImageSource)).toContain("rgb(241, 242, 244) 1px");
		expect(await page.locator(".gx-sl-stage .gx-sl-slide").first().evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
		expect(await page.locator(".gx-sl-work").evaluate((el) => getComputedStyle(el, "::before").backgroundColor)).toBe("rgb(121, 132, 140)");
		expect(await page.locator(".gx-sl-form").evaluate((el) => ({
			gutter: getComputedStyle(el).scrollbarGutter,
			track: getComputedStyle(el, "::-webkit-scrollbar").width,
			margin: getComputedStyle(el).borderRightWidth,
		}))).toEqual({ gutter: "stable", track: "12px", margin: "9px" });
		for (const width of [1157, 960, 800]) {
			await page.setViewportSize({ width, height: 708 });
			const overflow = await page.locator(".gx-sl-toolbar").evaluate((el) => {
				const bar = el.getBoundingClientRect();
				return [...el.querySelectorAll("button")].filter((button) => {
					const rect = button.getBoundingClientRect();
					return rect.top < bar.top || rect.bottom > bar.bottom || rect.left < bar.left || rect.right > bar.right;
				}).map((button) => button.textContent || button.getAttribute("aria-label"));
			});
			expect(overflow).toEqual([]);
		}
		await page.setViewportSize({ width: 600, height: 708 });
		expect((await page.locator(".gx-sl-main").boundingBox())!.width).toBe(await page.locator(".gx-sl-work").evaluate((el) => el.clientWidth));
		expect((await page.locator(".gx-sl-stage").boundingBox())!.width).toBeGreaterThan(550);
		await page.setViewportSize({ width: 1157, height: 708 });
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		expect(await page.getByRole("navigation", { name: "Slide thumbnails" }).isVisible()).toBe(true);
		expect((await page.locator(".gx-sl-stage").boundingBox())!.width).toBeCloseTo(main!.width - 132, 0);
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		await page.getByRole("button", { name: "Hide form", exact: true }).click();
		expect((await page.locator(".gx-sl-main").boundingBox())!.width).toBe(1157);
		await page.getByRole("button", { name: "Show form", exact: true }).click();
		await page.getByRole("button", { name: "Add text slide", exact: true }).click();
		expect(await page.locator(".gx-sl-stage .gx-sl-frame").count()).toBe(2);
		expect(await page.locator(".gx-sl-stage").evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
		await page.locator(".gx-sl-section").first().click();
		expect(await page.locator(".gx-sl-stage").evaluate((el) => el.scrollTop)).toBeLessThan(20);
		const preview = page.getByRole("region", { name: "Slide preview" });
		await page.getByRole("button", { name: "Export", exact: true }).focus();
		await page.keyboard.press("Tab");
		expect(await preview.evaluate((el) => document.activeElement === el)).toBe(true);
		expect(await preview.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
		await page.keyboard.press("PageDown");
		await page.waitForFunction(() => (document.querySelector(".gx-sl-stage")?.scrollTop ?? 0) > 50);
		expect(await preview.evaluate((el) => el.scrollTop)).toBeGreaterThan(50);
		await page.setViewportSize({ width: 600, height: 708 });
		await page.locator(".gx-sl-section").nth(1).click();
		expect(await page.locator(".gx-sl-stage").evaluate((el) => el.scrollTop)).toBeGreaterThan(50);
		const readDeck = async () => (await page.request.get(`${origin}/gotham/api/v1/decks/${deckId}`)).json();
		let stored = await readDeck();
		for (let attempt = 0; attempt < 20 && stored.slides?.length !== 2; attempt++) {
			await page.waitForTimeout(100);
			stored = await readDeck();
		}
		expect(stored).toMatchObject({ id: deckId, slides: [{ title: "Title" }, { title: "" }] });
		const renamed = await page.request.put(`${origin}/gotham/api/v1/decks/${deckId}`, {
			headers: { origin: origin! },
			data: { revision: (await readDeck()).revision, title: "A very long operations briefing deck title that does not fit the narrow header" },
		});
		expect(renamed.ok()).toBe(true);
		await page.setViewportSize({ width: 320, height: 480 });
		await page.reload();
		await page.locator(".gx-sl-head").waitFor();
		const headerBounds = await page.locator(".gx-sl-head").evaluate((el) => {
			const bar = el.getBoundingClientRect();
			return el.scrollWidth <= el.clientWidth && [...el.querySelectorAll("button")].every((button) => {
				const rect = button.getBoundingClientRect();
				return rect.left >= bar.left && rect.right <= bar.right;
			});
		});
		expect(headerBounds).toBe(true);
	} finally {
		if (deckId) await page.request.delete(`${origin}/gotham/api/v1/decks/${deckId}`).catch(() => undefined);
		await browser.close();
	}
});

test.skipIf(!origin)("Slides keeps the selected preview aligned after panel and viewport resizing", async () => {
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	const page = await browser.newPage({ viewport: { width: 1157, height: 708 } });
	let deckId: string | undefined;
	try {
		const login = await page.request.post(`${origin}/login/password`, {
			headers: { origin: origin! },
			data: { capToken: await capToken(origin!), username: process.env.FOSSANTIR_ADMIN_USERNAME, password: process.env.FOSSANTIR_ADMIN_PASSWORD },
		});
		expect(login.ok()).toBe(true);
		const created = await page.request.post(`${origin}/gotham/api/v1/decks`, {
			headers: { origin: origin! },
			data: {
				title: "Preview resizing",
				slides: Array.from({ length: 8 }, (_, i) => ({ id: crypto.randomUUID(), kind: "text", title: `Slide ${i + 1}`, body: "" })),
			},
		});
		expect(created.ok()).toBe(true);
		deckId = (await created.json()).id;
		await page.goto(`${origin}/workspace/slidesHomeApp?deck=${deckId}`);
		await page.locator(".gx-sl-section").nth(3).click();
		const aligned = async () => {
			await page.waitForFunction(() => {
				const stage = document.querySelector<HTMLElement>(".gx-sl-stage");
				const active = stage?.querySelector(".gx-sl-frame.gx-active");
				if (!stage || !active) return false;
				return Math.abs(active.getBoundingClientRect().top - stage.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(stage).paddingTop)) < 2;
			}, undefined, { timeout: 3000 });
			expect(await page.locator(".gx-sl-frame.gx-active h2").textContent()).toBe("Slide 4");
		};
		await aligned();
		await page.getByRole("button", { name: "Hide form", exact: true }).click();
		await aligned();
		await page.getByRole("button", { name: "Show form", exact: true }).click();
		await aligned();
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		await aligned();
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		await aligned();
		for (const width of [900, 600, 1157]) {
			await page.setViewportSize({ width, height: 708 });
			await aligned();
		}
	} finally {
		if (deckId) await page.request.delete(`${origin}/gotham/api/v1/decks/${deckId}`).catch(() => undefined);
		await browser.close();
	}
});
