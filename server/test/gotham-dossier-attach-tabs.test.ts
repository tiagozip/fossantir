import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("attachment tabs support arrow and boundary keys", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://dossier.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: await build.outputs[0].text() });
			if (path === "/gotham/api/v1/dossiers/host") return route.fulfill({ json: { id: "host", title: "Report", updatedAt: "2026-01-01T00:00:00Z", content: [{ type: "p", spans: [] }], objects: [] } });
			if (path === "/gotham/api/v1/graphs") return route.fulfill({ json: { data: [{ id: "g1", title: "Network", updatedAt: "2026-01-01T00:00:00Z" }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://dossier.test/workspace/dossier?dossier=host", { waitUntil: "domcontentloaded" });
		await page.getByLabel("Dossier text").waitFor();
		await page.getByRole("button", { name: "Insert", exact: true }).click();
		const maps = page.getByRole("tab", { name: "Maps" });
		const graphs = page.getByRole("tab", { name: "Graphs" });
		const decks = page.getByRole("tab", { name: "Slide decks" });
		await maps.focus();
		for (const init of [{ key: "ArrowRight", isComposing: true }, { key: "End", keyCode: 229 }, { key: "ArrowRight", ctrlKey: true }, { key: "ArrowLeft", altKey: true }, { key: "End", metaKey: true }, { key: "Home", shiftKey: true }]) {
			const cancelled = await maps.evaluate((node, values) => {
				const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...values });
				node.dispatchEvent(event);
				return event.defaultPrevented;
			}, init);
			expect(cancelled).toBe(false);
			expect(await maps.getAttribute("aria-selected")).toBe("true");
			expect(await maps.evaluate((node) => node === document.activeElement)).toBe(true);
		}
		await page.keyboard.press("ArrowRight");
		expect(await graphs.evaluate((node) => node === document.activeElement)).toBe(true);
		expect(await graphs.getAttribute("aria-selected")).toBe("true");
		await page.getByRole("button", { name: "Network" }).waitFor();
		await page.keyboard.press("End");
		expect(await decks.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowRight");
		expect(await maps.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Home");
		expect(await maps.getAttribute("aria-selected")).toBe("true");
		await page.keyboard.press("ArrowLeft");
		expect(await decks.getAttribute("aria-selected")).toBe("true");
	} finally {
		await browser.close();
	}
}, 60_000);
