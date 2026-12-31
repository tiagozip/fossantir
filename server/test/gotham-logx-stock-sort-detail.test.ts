import { expect, test } from "bun:test";
import { chromium } from "playwright";

const styles = Promise.all([
	Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text(),
	Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	Bun.file(new URL("../../web/gotham/logx.css", import.meta.url)).text(),
]);

const labels = ["Store", "Product", "Category", "On hand", "Reorder at", "Status"];
const headers = labels.map((label) => `<th scope="col" aria-sort="none"><button type="button" class="gx-lx-sort">${label}</button></th>`).join("");
const cells = ["Lisbon", "Backpack", "Travel", "12", "10", "OK"].map((value) => `<td>${value}</td>`).join("");

test("stock sort carets do not move column boundaries", async () => {
	const browser = await chromium.launch({ args: ["--disable-gpu", "--single-process", "--no-zygote"] });
	try {
		const page = await browser.newPage();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${(await styles).join("\n")}</style></head><body class="bp6-dark" style="margin:0"><div class="gx-lx-table"><table class="bp6-html-table bp6-compact"><thead><tr>${headers}</tr></thead><tbody><tr>${cells}</tr></tbody></table></div></body></html>`);
		for (const width of [1280, 320]) {
			await page.setViewportSize({ width, height: 720 });
			const result = await page.evaluate(() => {
				const header = document.querySelectorAll("th")[3];
				const button = header?.querySelector("button");
				if (!button) throw new Error("Missing On hand sort button");
				const widths = () => Array.from(document.querySelectorAll("th"), (cell) => cell.getBoundingClientRect().width);
				const before = widths();
				header.setAttribute("aria-sort", "ascending");
				button.insertAdjacentHTML("beforeend", '<svg class="gx-icon" width="12" height="12" aria-hidden="true"></svg>');
				const icon = button.querySelector("svg");
				if (!icon) throw new Error("Missing sort caret");
				const after = widths();
				const caretWidth = icon.getBoundingClientRect().width;
				icon.remove();
				header.setAttribute("aria-sort", "none");
				return { before, after, caretWidth };
			});
			expect(result.caretWidth).toBe(12);
			expect(result.after).toEqual(result.before);
		}
	} finally {
		await browser.close();
	}
});
