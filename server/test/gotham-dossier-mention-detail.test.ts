import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("inline mention icons follow forced colors without losing their normal ontology color", async () => {
	const css = await Bun.file(`${import.meta.dir}/../../web/gotham/dossier.css`).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ colorScheme: "dark", forcedColors: "active" });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><section class="gx-ds-doc"><span class="gx-ds-chip" role="link" tabindex="0"><svg fill="#142130" aria-hidden="true"><path d="M0 0h10v10z" /></svg><span class="gx-ds-chip-label">Example</span></span></section></body></html>');
		await page.addStyleTag({ content: css });
		const ink = () => page.locator(".gx-ds-chip path").evaluate((path) => {
			const style = getComputedStyle(path);
			return { icon: style.fill, label: style.color };
		});
		const chip = page.getByRole("link", { name: "Example" });
		const decoration = () => chip.locator(".gx-ds-chip-label").evaluate((label) => getComputedStyle(label).textDecorationLine);
		for (const colorScheme of ["dark", "light"] as const) {
			await page.emulateMedia({ colorScheme, forcedColors: "active" });
			const { icon, label } = await ink();
			expect(icon).toBe(label);
			expect(await decoration()).toBe("none");
			await chip.hover();
			expect(await decoration()).toBe("underline");
			await page.mouse.move(0, 0);
		}
		await page.emulateMedia({ forcedColors: "none" });
		await chip.hover();
		expect(await decoration()).toBe("none");
		expect(await ink()).toEqual({ icon: "rgb(20, 33, 48)", label: "rgb(73, 105, 148)" });
	} finally {
		await browser.close();
	}
});
