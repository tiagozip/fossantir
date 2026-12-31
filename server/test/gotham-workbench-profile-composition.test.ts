import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("profile editor retains its draft when Escape belongs to input composition", async () => {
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
		const trigger = page.getByRole("button", { name: "Edit default", exact: true });
		await trigger.click();
		const dialog = page.getByRole("dialog");
		const title = dialog.getByLabel("Panel 1 title", { exact: true });
		await title.fill("Permit review");
		for (const legacy of [false, true]) {
			await title.evaluate((element, legacy) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 27 })), legacy);
			expect(await dialog.count()).toBe(1);
			expect(await title.inputValue()).toBe("Permit review");
			expect(await title.evaluate((element) => document.activeElement === element)).toBe(true);
		}
		for (const legacy of [false, true]) {
			const uncanceled = await title.evaluate((element, legacy) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 13 })), legacy);
			expect(uncanceled).toBe(true);
		}
		await title.focus();
		await page.keyboard.press("End");
		await page.keyboard.press("Space");
		await page.keyboard.type("updated");
		expect(await title.inputValue()).toBe("Permit review updated");
		await title.fill("Permit review");
		const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
		await cancel.focus();
		for (const legacy of [false, true]) {
			const allowed = await cancel.evaluate((element, legacy) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 27 })), legacy);
			expect(allowed).toBe(true);
			await page.waitForTimeout(400);
			expect(await dialog.count()).toBe(1);
			expect(await title.inputValue()).toBe("Permit review");
			expect(await cancel.evaluate((element) => document.activeElement === element)).toBe(true);
		}
		await cancel.dispatchEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
		await cancel.dispatchEvent("keydown", { key: "Process", code: "Process", bubbles: true, cancelable: true, isComposing: true, keyCode: 229 });
		await cancel.dispatchEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true });
		await page.waitForTimeout(400);
		expect(await dialog.count()).toBe(1);
		expect(await cancel.evaluate((element) => !element.classList.contains("bp6-active") && document.activeElement === element)).toBe(true);
		const apply = dialog.getByRole("button", { name: "Apply profile", exact: true });
		await apply.focus();
		for (const legacy of [false, true]) {
			await apply.dispatchEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
			await apply.dispatchEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 32 });
			await page.waitForTimeout(400);
			expect(await dialog.count()).toBe(1);
			expect(await page.getByLabel("Applied profile").textContent()).toBe("null");
			expect(await apply.evaluate((element) => !element.classList.contains("bp6-active") && document.activeElement === element)).toBe(true);
		}
		const addRequirement = dialog.getByRole("button", { name: "Add requirement", exact: true });
		await addRequirement.focus();
		await addRequirement.dispatchEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
		await addRequirement.dispatchEvent("keydown", { key: "Process", code: "Process", bubbles: true, cancelable: true, isComposing: true, keyCode: 229 });
		await addRequirement.dispatchEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true });
		await page.waitForTimeout(400);
		expect(await dialog.getByLabel("Requirement 5", { exact: true }).count()).toBe(0);
		expect(await addRequirement.evaluate((element) => !element.classList.contains("bp6-active") && document.activeElement === element)).toBe(true);
		const closeButton = dialog.getByRole("button", { name: "Close", exact: true });
		await closeButton.focus();
		await closeButton.dispatchEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
		await closeButton.dispatchEvent("keydown", { key: "Process", code: "Process", bubbles: true, cancelable: true, isComposing: true, keyCode: 229 });
		await closeButton.dispatchEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true });
		await page.waitForTimeout(400);
		expect(await dialog.count()).toBe(1);
		expect(await closeButton.evaluate((element) => !element.classList.contains("bp6-active") && document.activeElement === element)).toBe(true);
		for (const legacy of [false, true]) {
			const allowed = await closeButton.evaluate((element, legacy) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 27 })), legacy);
			expect(allowed).toBe(true);
			await page.waitForTimeout(400);
			expect(await dialog.count()).toBe(1);
			expect(await title.inputValue()).toBe("Permit review");
			expect(await closeButton.evaluate((element) => document.activeElement === element)).toBe(true);
		}
		await apply.focus();
		await page.keyboard.press("Enter");
		expect(JSON.parse(await page.getByLabel("Applied profile").textContent() ?? "null").tabs[0].label).toBe("Permit review");
		await trigger.click();
		await title.fill("Discard this draft");
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });
		await trigger.and(page.locator(":focus")).waitFor();
		await trigger.click();
		expect(await title.inputValue()).toBe("Checklist");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await dialog.waitFor({ state: "detached" });
	} finally {
		await browser.close();
		await server.stop(true);
	}
});
