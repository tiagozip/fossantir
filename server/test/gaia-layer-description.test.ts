import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("layer descriptions preserve multiline drafts, cancel edits and save trimmed text", async () => {
	const fixture = await Bun.build({ entrypoints: [join(import.meta.dir, "fixtures/gaia-layer-description.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	expect(fixture.success).toBe(true);
	const output = fixture.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing fixture bundle");
	const js = await output.text();
	const stylesheet = fixture.outputs.find((item) => item.path.endsWith(".css"));
	if (!stylesheet) throw new Error("Missing fixture stylesheet");
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${await stylesheet.text()}`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
		});
		await page.goto("http://localhost/");
		const open = page.getByRole("button", { name: "Describe layer" });
		await open.click();
		const input = page.getByRole("textbox", { name: "Description", exact: true });
		await input.waitFor();
		await page.waitForFunction(() => document.activeElement?.id === "gx-layer-description");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const focus = await input.evaluate(element => { const css = getComputedStyle(element); return { style: css.outlineStyle, width: css.outlineWidth, color: css.outlineColor, background: css.backgroundColor }; });
			expect(focus.style).toBe("solid");
			expect(focus.width).toBe("2px");
			expect(focus.color).not.toBe(focus.background);
		}
		await page.emulateMedia({ forcedColors: "none" });
		await input.fill("Cancelled draft");
		expect(await input.evaluate((element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, isComposing: true, bubbles: true, cancelable: true })))).toBe(true);
		expect(await page.getByRole("dialog").count()).toBe(1);
		expect(await input.inputValue()).toBe("Cancelled draft");
		expect(await input.evaluate((element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 229, bubbles: true, cancelable: true })))).toBe(true);
		expect(await page.getByRole("dialog").count()).toBe(1);
		expect(await input.inputValue()).toBe("Cancelled draft");
		await page.keyboard.press("Escape");
		await page.getByRole("dialog").waitFor({ state: "detached" });
		expect(await page.getByRole("status").innerText()).toBe("No description");
		await open.click();
		expect(await input.inputValue()).toBe("");
		await input.fill("  Coastal terminals\nPassenger services  ");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await page.getByRole("dialog").waitFor({ state: "detached" });
		expect(await page.getByRole("status").textContent()).toBe("Coastal terminals\nPassenger services");
		await open.click();
		await page.getByRole("dialog", { name: "Edit description" }).waitFor();
		expect(await input.inputValue()).toBe("Coastal terminals\nPassenger services");
		expect(await input.getAttribute("maxlength")).toBe("2000");
		await input.fill("Not saved");
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await open.click();
		expect(await input.inputValue()).toBe("Coastal terminals\nPassenger services");
		await input.fill("   ");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await page.getByRole("dialog").waitFor({ state: "detached" });
		expect(await page.getByRole("status").innerText()).toBe("No description");
	} finally {
		await browser.close();
	}
}, 240_000);
