import { expect, test } from "bun:test";
import { chromium } from "playwright";

for (const kind of ["mention", "empty"] as const) {
	test(`a caret in ${kind} survives remote content replacement`, async () => {
		const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
		const block = (text: string) => ({ type: "p", spans: text ? [{ text }] : [] });
		const paragraph = kind === "mention" ? { type: "p", spans: [{ text: "Hello " }, { object: "person/1", label: "Alice" }] } : block("");
		let report = { id: "host", title: "Report", updatedAt: "2026-01-01T00:00:00Z", content: [paragraph, block("Old footer")], objects: [] };
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.route("http://dossier.test/**", async (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
				if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: await build.outputs[0].text() });
				if (path === "/gotham/api/v1/dossiers/host") {
					if (route.request().method() === "PUT") report = { ...report, ...route.request().postDataJSON(), updatedAt: "2026-01-03T00:00:00Z" };
					return route.fulfill({ json: report });
				}
				if (path.includes("/objects/person/1")) return route.fulfill({ status: 404, json: {} });
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://dossier.test/workspace/dossier?dossier=host", { waitUntil: "domcontentloaded" });
			const editor = page.getByLabel("Dossier text");
			await editor.getByText("Old footer").waitFor();
			await editor.focus();
			await editor.locator("p").first().evaluate((p) => getSelection()?.setBaseAndExtent(p, p.childNodes.length, p, p.childNodes.length));
			report = { ...report, updatedAt: "2026-01-02T00:00:00Z", content: [block("Introduction"), paragraph, block("Remote footer")] };
			await page.evaluate(() => window.dispatchEvent(new Event("focus")));
			await editor.getByText("Remote footer").waitFor();
			await page.keyboard.type("X");
			expect(await editor.locator("p").nth(1).innerText()).toContain("X");
			await page.keyboard.press("ControlOrMeta+s");
			await page.getByText("Saved", { exact: true }).waitFor();
			const expected = kind === "mention" ? { type: "p", spans: [{ text: "Hello " }, { object: "person/1", label: "Alice" }, { text: "X" }] } : block("X");
			expect(report.content).toEqual([block("Introduction"), expected, block("Remote footer")]);
		} finally {
			await browser.close();
		}
	}, 60_000);
}
