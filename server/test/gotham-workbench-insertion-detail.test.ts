import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;
const css = (await Promise.all([
	Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text(),
	Bun.file(`${root}/web/gotham/gotham.css`).text(),
	Bun.file(`${root}/web/gotham/workbench-reorder.css`).text(),
])).join("\n");

test("neutral card insertion indicators retain their original offset in every color mode", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ deviceScaleFactor: 1.5 });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-wb"><button class="gx-wb-card gx-insert-before">Before</button><button class="gx-wb-card gx-insert-after">After</button><button class="gx-wb-card gx-on gx-insert-before">Selected</button></div><div class="gx-wb gx-lx"><button class="gx-wb-card gx-insert-before">Delivery</button></div></body></html>`);
		const inset = (label: string) => page.getByRole("button", { name: label, exact: true }).evaluate((element) => {
			const card = getComputedStyle(element);
			const marker = getComputedStyle(element, "::before");
			return Number.parseFloat(card.borderLeftWidth) + Number.parseFloat(marker.left);
		});
		for (const mode of ["none", "active"] as const) {
			await page.emulateMedia({ forcedColors: mode });
			expect(await inset("Before")).toBe(-1);
			expect(await inset("After")).toBe(-1);
			expect(await inset("Selected")).toBe(0);
			expect(await inset("Delivery")).toBe(0);
		}
	} finally {
		await browser.close();
	}
});
