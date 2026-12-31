import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Dossier popover triggers ignore composing and interrupted activation keys", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0].text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://dossier.test/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
			if (path === "/gotham/api/v1/dossiers/report") return route.fulfill({ json: { id: "report", title: "Report", updatedAt: "2026-01-01T00:00:00Z", objects: [], content: [{ type: "p", spans: [{ text: "Evidence" }] }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://dossier.test/workspace/dossier?dossier=report");
		await page.getByLabel("Dossier text").getByText("Evidence").waitFor();
		await page.getByLabel("Dossier text").locator("p").evaluate((p) => getSelection()?.selectAllChildren(p));
		await page.waitForFunction(() => getSelection()?.toString() === "Evidence");
		for (const [name, field] of [["Add link", "Link URL"], ["Insert", "Search objects to mention"]]) {
			const button = page.getByRole("button", { name, exact: true });
			const open = () => button.getAttribute(name === "Insert" ? "aria-pressed" : "aria-expanded");
			await button.focus();
			for (const [key, down, up] of [["Enter", { isComposing: true }, {}], [" ", { keyCode: 229 }, { keyCode: 229 }], ["Enter", { isComposing: true }, { isComposing: true }]] as const) {
				await button.evaluate((element, values) => element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...values })), { key, ...down });
				await button.evaluate((element, values) => element.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, cancelable: true, ...values })), { key, ...up });
				expect(await open()).toBe("false");
				expect(await button.evaluate((element) => element === document.activeElement && !element.classList.contains("bp6-active"))).toBe(true);
			}
			for (const key of name === "Add link" ? [" ", "Enter"] : []) {
				await button.evaluate((element, value) => {
					element.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
					element.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
					element.dispatchEvent(new KeyboardEvent("keydown", { key: "Process", keyCode: 229, isComposing: true, bubbles: true, cancelable: true }));
					element.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
					element.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true }));
				}, key);
				expect(await open()).toBe("false");
			}
			if (name === "Add link") {
				await button.dispatchEvent("keydown", { key: " ", bubbles: true });
				await button.dispatchEvent("keyup", { key: " ", keyCode: 229, bubbles: true });
				expect(await open()).toBe("false");
				expect(await button.evaluate((element) => !element.classList.contains("bp6-active"))).toBe(true);
			}
			await button.press("Space");
			const input = page.locator(`input[aria-label="${field}"], input[placeholder="${field}"]`);
			await input.waitFor({ timeout: 5000 });
			expect(await open()).toBe("true");
			await input.press("Escape");
			await input.waitFor({ state: "hidden" });
		}
	} finally {
		await browser.close();
	}
}, 60_000);
