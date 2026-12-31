import { expect, test } from "bun:test";
import { chromium } from "playwright";

const styles = Promise.all([
	Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text(),
	Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	Bun.file(new URL("../../web/gotham/logx.css", import.meta.url)).text(),
]);

test("checked filter choices remain visible in forced colors without focus", async () => {
	const browser = await chromium.launch({ args: ["--disable-gpu"] });
	try {
		const page = await browser.newPage();
		await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${(await styles).join("\n")}</style></head><body class="bp6-dark"><ul class="bp6-menu gx-lx-filter-menu"><li><a class="bp6-menu-item" role="menuitemradio" aria-checked="false"><span class="bp6-menu-item-text">All stores</span></a></li><li><a class="bp6-menu-item bp6-active" role="menuitemradio" aria-checked="true"><span class="bp6-menu-item-text">Lisbon</span></a></li></ul><button>Outside</button></body></html>`);
		await page.getByRole("button", { name: "Outside" }).focus();
		const checked = page.getByRole("menuitemradio", { checked: true });
		expect(await checked.evaluate((element) => getComputedStyle(element).borderInlineStartStyle)).toBe("solid");
		expect(await checked.evaluate((element) => getComputedStyle(element).borderInlineStartWidth)).toBe("3px");
	} finally {
		await browser.close();
	}
});
