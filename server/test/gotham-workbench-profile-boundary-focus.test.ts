import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("profile reorder boundaries and singleton insertion retain usable focus", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-profile-editor.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}`);
		await page.getByRole("button", { name: "Edit default", exact: true }).click();
		const dialog = page.getByRole("dialog");
		const addPanel = dialog.getByRole("button", { name: "Add panel", exact: true });
		await addPanel.focus();
		await page.keyboard.press("Enter");
		expect(await addPanel.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Enter");
		expect(await dialog.getByLabel("Panel 6 title", { exact: true }).inputValue()).toBe("Profile");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("button", { name: "Edit default", exact: true }).click();
		for (const [noun, label] of [["panel", "Panel"], ["requirement", "Requirement"]]) {
			const title = (index: number) => dialog.getByLabel(`${label} ${index}${noun === "panel" ? " title" : ""}`, { exact: true });
			const value = await title(3).inputValue();
			await dialog.getByRole("button", { name: `Move ${noun} 3 down`, exact: true }).focus();
			await page.keyboard.press("Enter");
			expect(await title(4).inputValue()).toBe(value);
			expect(await title(4).evaluate((element) => document.activeElement === element)).toBe(true);
			const first = await title(2).inputValue();
			await dialog.getByRole("button", { name: `Move ${noun} 2 up`, exact: true }).focus();
			await page.keyboard.press("Enter");
			expect(await title(1).inputValue()).toBe(first);
			expect(await title(1).evaluate((element) => document.activeElement === element)).toBe(true);
		}
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("button", { name: "Edit unavailable type", exact: true }).click();
		await dialog.getByLabel("New panel content", { exact: true }).selectOption("checklist");
		await dialog.getByRole("button", { name: "Add panel", exact: true }).focus();
		await page.keyboard.press("Enter");
		const added = dialog.getByLabel("Panel 2 title", { exact: true });
		expect(await added.inputValue()).toBe("Checklist");
		expect(await added.evaluate((element) => document.activeElement === element)).toBe(true);
		await added.fill("Permit steps");
		await dialog.getByRole("button", { name: "Apply profile", exact: true }).click();
		expect(JSON.parse(await page.getByLabel("Applied profile").textContent() ?? "null").tabs[1].label).toBe("Permit steps");
	} finally {
		await browser.close();
		await server.stop(true);
	}
});
