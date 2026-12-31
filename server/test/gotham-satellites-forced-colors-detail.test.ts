import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("satellite facet markers and selection remain visible in forced colors", async () => {
	const css = await Bun.file(join(root, "web/gotham/satellites.css")).text();
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: () => new Response(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}\n${css}</style></head><body class="bp6-dark"><button class="gx-sat-row gx-on" aria-pressed="true"><span class="gx-sat-label"><i style="background: red"></i><span>Weather</span></span><span class="gx-sat-bar"><span style="width: 50%"></span></span></button><button class="gx-sat-row gx-off" aria-pressed="false"><span class="gx-sat-label"><i style="background: blue"></i><span>Imaging</span></span><span class="gx-sat-bar"><span style="width: 50%"></span></span></button><span class="gx-sat-layer"><i style="background: green"></i></span><fieldset class="gx-sat-sensors"><button class="bp6-button bp6-small bp6-active" aria-pressed="true">MSI</button><button class="bp6-button bp6-small" aria-pressed="false">SAR</button></fieldset><ul class="bp6-menu gx-sat-passes"><li><a class="bp6-menu-item gx-sat-pass bp6-active" tabindex="0"><span>Window one</span></a></li><li><a class="bp6-menu-item gx-sat-pass" tabindex="0"><span>Window two</span></a></li></ul></body></html>`, { headers: { "content-type": "text/html" } }),
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ forcedColors: "active" });
		await page.goto(server.url.href);
		for (const selector of [".gx-sat-row.gx-on", ".gx-sat-row.gx-on .gx-sat-label i", ".gx-sat-layer i", ".gx-sat-row.gx-on .gx-sat-bar span"]) {
			const style = await page.locator(selector).evaluate((element) => {
				const computed = getComputedStyle(element);
				return { border: computed.borderTopStyle, width: computed.borderTopWidth };
			});
			expect(style).toEqual({ border: "solid", width: "1px" });
		}
		for (const selector of [".gx-sat-row.gx-off .gx-sat-label i", ".gx-sat-row.gx-off .gx-sat-bar span"]) {
			expect(await page.locator(selector).evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
		}
		const sensorStyles = await page.locator(".gx-sat-sensors button").evaluateAll((buttons) => buttons.map((button) => {
			const style = getComputedStyle(button);
			return { background: style.backgroundColor, color: style.color, border: style.borderColor, borderWidth: style.borderTopWidth, outline: style.outlineStyle };
		}));
		expect(sensorStyles[0]).not.toEqual(sensorStyles[1]);
		const passStyles = await page.locator(".gx-sat-pass").evaluateAll((items) => items.map((item) => {
			const style = getComputedStyle(item);
			return { background: style.backgroundColor, color: style.color, border: style.borderColor, borderWidth: style.borderTopWidth, outline: style.outlineStyle };
		}));
		expect(passStyles[0]).not.toEqual(passStyles[1]);
		for (const selector of [".gx-sat-sensors .bp6-active", ".gx-sat-pass.bp6-active"]) {
			const item = page.locator(selector);
			await item.focus();
			expect(await item.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await page.locator(".gx-sat-row.gx-on .gx-sat-label i").evaluate((element) => getComputedStyle(element).borderTopStyle)).toBe("none");
		expect(await page.locator(".gx-sat-row.gx-off .gx-sat-label i").evaluate((element) => getComputedStyle(element).opacity)).toBe("0.5");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
