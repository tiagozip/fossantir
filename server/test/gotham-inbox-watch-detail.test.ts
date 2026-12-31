import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { InboxWatch } from "../../web/gotham/inbox-watch";

test("distinguishes literal marker text from empty and missing watch values", async () => {
	const event = {
		key: "event",
		title: "Object updated",
		at: "2026-01-01T00:00:00Z",
		object: { type: "airports", pk: "airport-1" },
		before: { description: "(empty)", status: "—" },
		after: { description: "" },
	};
	const markup = renderToStaticMarkup(createElement(InboxWatch, { event, events: [event] }));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(markup);
		await page.addStyleTag({ content: await Bun.file(`${import.meta.dir}/../../web/gotham/inbox.css`).text() });
		await page.evaluate(() => {
			document.documentElement.classList.add("bp6-dark");
			document.body.classList.add("bp6-dark");
		});
		const description = page.getByRole("row").filter({ hasText: "Description" });
		const status = page.getByRole("row").filter({ hasText: "Status" });
		expect(await description.locator("del").textContent()).toBe("(empty)");
		expect(await description.locator("ins").textContent()).toBe("(empty)");
		expect(await description.locator("del .gx-ib-watch-placeholder").count()).toBe(0);
		const empty = description.locator("ins .gx-ib-watch-placeholder");
		expect(await empty.getAttribute("title")).toBe("Empty value");
		expect(await empty.evaluate((element) => getComputedStyle(element).fontStyle)).toBe("italic");
		expect(await empty.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(143, 153, 168)");
		expect(await description.locator("del").evaluate((element) => getComputedStyle(element).fontStyle)).toBe("normal");
		expect(await status.locator("del").textContent()).toBe("—");
		expect(await status.locator("ins").textContent()).toBe("—");
		expect(await status.locator("del .gx-ib-watch-placeholder").count()).toBe(0);
		const missing = status.locator("ins .gx-ib-watch-placeholder");
		expect(await missing.getAttribute("title")).toBe("Missing value");
		expect(await missing.evaluate((element) => getComputedStyle(element).fontStyle)).toBe("italic");
		expect(await status.locator("del").evaluate((element) => getComputedStyle(element).fontStyle)).toBe("normal");
	} finally {
		await browser.close();
	}
});
