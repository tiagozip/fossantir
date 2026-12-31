import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("removing profile rows retains keyboard focus in the editor", async () => {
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
		const remove = async (name: string) => {
			await dialog.getByRole("button", { name, exact: true }).focus();
			await page.keyboard.press("Enter");
		};
		const focused = async (label: string) => dialog.getByLabel(label, { exact: true }).evaluate((element) => document.activeElement === element);
		await remove("Remove panel 2");
		expect(await focused("Panel 2 title")).toBe(true);
		expect(await dialog.getByLabel("Panel 2 title", { exact: true }).inputValue()).toBe("Links");
		await remove("Remove panel 3");
		expect(await focused("Panel 2 title")).toBe(true);
		await remove("Remove panel 2");
		expect(await focused("Panel 1 title")).toBe(true);
		expect(await dialog.getByRole("button", { name: "Remove panel 1", exact: true }).isDisabled()).toBe(true);
		await remove("Remove requirement 2");
		expect(await focused("Requirement 2")).toBe(true);
		await remove("Remove requirement 3");
		expect(await focused("Requirement 2")).toBe(true);
		await remove("Remove requirement 2");
		expect(await focused("Requirement 1")).toBe(true);
		await remove("Remove requirement 1");
		expect(await dialog.getByRole("button", { name: "Add requirement", exact: true }).evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("Enter");
		expect(await dialog.getByLabel("Requirement 1", { exact: true }).inputValue()).toBe("New requirement");
		await dialog.getByRole("button", { name: "Apply profile", exact: true }).click();
		const applied = JSON.parse(await page.getByLabel("Applied profile").textContent() ?? "null");
		expect(applied.tabs.map((tab: { label: string }) => tab.label)).toEqual(["Checklist"]);
		expect(applied.checklist.map((step: { label: string }) => step.label)).toEqual(["New requirement"]);
	} finally {
		await browser.close();
		await server.stop(true);
	}
});
