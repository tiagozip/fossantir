import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("Gaia tooltips dismiss on Escape without losing trigger focus", async () => {
	const root = resolve(import.meta.dir, "../..");
	const scratch = mkdtempSync(join(tmpdir(), "gaia-tooltip-"));
	const browser = await chromium.launch();
	try {
		symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"));
		await Bun.write(join(scratch, "preview.tsx"), `import {Button} from "@blueprintjs/core";import {GaiaTooltip as Tooltip} from ${JSON.stringify(join(root, "web/gotham/gaia-tooltip.tsx"))};import {useState} from "react";import {createRoot} from "react-dom/client";const App=()=>{const [disabled,setDisabled]=useState(false);window.setToolDisabled=setDisabled;return <Tooltip disabled={disabled} content="Draw annotation" placement="left" hoverOpenDelay={400}><Button disabled={disabled} aria-label="Draw annotation" style={{margin:100}}>Draw</Button></Tooltip>};createRoot(document.getElementById("root")).render(<App/>);`);
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		expect(result.success).toBe(true);
		const js = await result.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!js) throw new Error("Missing preview script");
		const stylesheet = result.outputs.find(output => output.path.endsWith(".css"));
		if (!stylesheet) throw new Error("Missing preview stylesheet");
		const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${await stylesheet.text()}`;
		const page = await browser.newPage();
		await page.route("http://localhost/**", route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
		});
		await page.goto("http://localhost/");
		const button = page.getByRole("button", { name: "Draw annotation", exact: true });
		const tooltip = page.locator(".bp6-tooltip");
		await button.focus();
		await button.hover();
		await tooltip.waitFor();
		expect(await tooltip.evaluate(element => getComputedStyle(element).pointerEvents)).toBe("none");
		expect(await tooltip.evaluate(element => {
			const box = element.getBoundingClientRect();
			const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
			return !hit || !element.contains(hit);
		})).toBe(true);
		await button.evaluate(element => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true })));
		expect(await tooltip.count()).toBe(1);
		await button.evaluate(element => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true })));
		expect(await tooltip.count()).toBe(1);
		await button.press("Escape");
		await tooltip.waitFor({ state: "detached", timeout: 5000 });
		expect(await button.evaluate(element => element === document.activeElement)).toBe(true);
		await page.mouse.move(700, 500);
		await button.hover();
		await tooltip.waitFor();
		expect(await tooltip.textContent()).toBe("Draw annotation");
		await page.evaluate(() => (window as unknown as { setToolDisabled: (value: boolean) => void }).setToolDisabled(true));
		await tooltip.waitFor({ state: "detached", timeout: 5000 });
		expect(await button.isDisabled()).toBe(true);
		await page.mouse.move(700, 500);
		await page.evaluate(() => (window as unknown as { setToolDisabled: (value: boolean) => void }).setToolDisabled(false));
		await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await tooltip.count()).toBe(0);
		await button.hover();
		await tooltip.waitFor();
		expect(await tooltip.textContent()).toBe("Draw annotation");
		await page.mouse.move(700, 500);
		await page.evaluate(() => {
			const input = document.createElement("input");
			input.setAttribute("aria-label", "Other editor");
			document.body.append(input);
			input.focus();
		});
		const editor = page.getByRole("textbox", { name: "Other editor", exact: true });
		await button.hover();
		await tooltip.waitFor();
		for (const options of [{ isComposing: true, keyCode: 27 }, { isComposing: false, keyCode: 229 }]) {
			await editor.evaluate((element, options) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options })), options);
			expect(await tooltip.count()).toBe(1);
			expect(await editor.evaluate(element => element === document.activeElement)).toBe(true);
		}
		await editor.press("Escape");
		await tooltip.waitFor({ state: "detached", timeout: 5000 });
		expect(await editor.evaluate(element => element === document.activeElement)).toBe(true);
		await page.mouse.move(700, 500);
		await button.hover();
		await page.evaluate(() => (window as unknown as { setToolDisabled: (value: boolean) => void }).setToolDisabled(true));
		await page.waitForTimeout(600);
		const consumed = await editor.evaluate(element => !element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
		expect(consumed).toBe(false);
		await page.mouse.move(700, 500);
		await page.evaluate(() => (window as unknown as { setToolDisabled: (value: boolean) => void }).setToolDisabled(false));
		await page.waitForTimeout(600);
		expect(await tooltip.count()).toBe(0);
		await page.clock.install();
		await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 60_000));
		await button.hover();
		await page.evaluate(() => (window as unknown as { setToolDisabled: (value: boolean) => void }).setToolDisabled(true));
		expect(await button.isDisabled()).toBe(true);
		await page.evaluate(() => (window as unknown as { setToolDisabled: (value: boolean) => void }).setToolDisabled(false));
		expect(await button.isEnabled()).toBe(true);
		await page.clock.runFor(600);
		expect(await tooltip.count()).toBe(0);
		await page.mouse.move(700, 500);
		await button.hover();
		await page.clock.runFor(600);
		expect(await tooltip.count()).toBe(1);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
