import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps shortcut sheet header and footer visible while the rows scroll", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing Graph bundle");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
		const types = [
			{ apiName: "org", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } },
			{ apiName: "person", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } },
		];
		await page.route("http://localhost:8904/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: types } });
			if (path.endsWith("/org/outgoingLinkTypes")) return route.fulfill({ json: { data: [{ apiName: "staff", displayName: "Staff", objectTypeApiName: "person", cardinality: "MANY" }] } });
			if (path.endsWith("/objects/org/1")) return route.fulfill({ json: { __apiName: "org", __primaryKey: "1", __title: "Halden" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8904/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "org", pk: "1" }])));
		await page.addStyleTag({ content: `${blueprint}\n${css}` });
		await page.addScriptTag({ content: js });
		await page.locator(".gg-canvas").waitFor();
		await page.keyboard.press("?");
		const sheet = page.locator(".gg-shortcut-sheet");
		await sheet.waitFor();
		await page.waitForFunction(() => document.activeElement?.closest(".gg-shortcut-sheet .bp6-dialog-footer"));
		for (const [width, height] of [[400, 300], [320, 240], [640, 360], [1157, 240], [1157, 648]]) {
			await page.setViewportSize({ width, height });
			const frame = await sheet.evaluate((dialog) => {
				const body = dialog.querySelector<HTMLElement>(".bp6-dialog-body");
				const header = dialog.querySelector(".bp6-dialog-header");
				const close = dialog.querySelector(".bp6-dialog-footer button");
				if (!body || !header || !close) throw new Error("Missing shortcut sheet frame");
				const inside = (element: Element) => {
					const box = element.getBoundingClientRect();
					return box.top >= 0 && box.left >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
				};
				return { header: inside(header), close: inside(close), dialog: inside(dialog), scrolls: body.scrollHeight > body.clientHeight, overflow: getComputedStyle(body).overflowY };
			});
			expect(frame).toMatchObject({ header: true, close: true, dialog: true });
			if (height <= 360) expect(frame).toMatchObject({ scrolls: true, overflow: "auto" });
		}
		await sheet.locator(".bp6-dialog-footer").getByRole("button", { name: "Close", exact: true }).click();
		await sheet.waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 1157, height: 648 });
		const org = page.locator('[data-node="org:1"]');
		await org.waitFor();
		await org.locator(".gg-tile").click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "Create new search…" }).click();
		const newSearch = page.locator(".gg-new-search");
		await newSearch.waitFor();
		for (const [width, height] of [[400, 300], [320, 240], [320, 200], [1157, 240], [1157, 648]]) {
			await page.setViewportSize({ width, height });
			const frame = await newSearch.evaluate((dialog) => {
				const body = dialog.querySelector<HTMLElement>(".bp6-dialog-body");
				const header = dialog.querySelector(".bp6-dialog-header");
				const search = dialog.querySelector('.bp6-dialog-footer button[type="submit"]');
				if (!body || !header || !search) throw new Error("Missing Create new search frame");
				const inside = (element: Element) => {
					const box = element.getBoundingClientRect();
					return box.top >= 0 && box.left >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
				};
				return { header: inside(header), search: inside(search), dialog: inside(dialog), scrolls: body.scrollHeight > body.clientHeight, overflow: getComputedStyle(body).overflowY };
			});
			expect(frame).toMatchObject({ header: true, search: true, dialog: true });
			if (height <= 240) expect(frame).toMatchObject({ scrolls: true, overflow: "auto" });
		}
		await newSearch.getByRole("button", { name: "Cancel", exact: true }).click();
		await newSearch.waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 1157, height: 648 });
		await org.locator(".gg-tile").click({ button: "right" });
		await page.getByRole("menuitem", { name: "Edit label…" }).click();
		const labelEdit = page.locator(".gg-label-edit");
		await labelEdit.waitFor();
		for (const [width, height] of [[400, 300], [320, 200], [320, 180], [1157, 180], [1157, 648]]) {
			await page.setViewportSize({ width, height });
			const frame = await labelEdit.evaluate((dialog) => {
				const body = dialog.querySelector<HTMLElement>(".bp6-dialog-body");
				const header = dialog.querySelector(".bp6-dialog-header");
				const save = dialog.querySelector('.bp6-dialog-footer button[type="submit"]');
				if (!body || !header || !save) throw new Error("Missing Edit label frame");
				const inside = (element: Element) => {
					const box = element.getBoundingClientRect();
					return box.top >= 0 && box.left >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
				};
				return { header: inside(header), save: inside(save), dialog: inside(dialog), overflow: getComputedStyle(body).overflowY };
			});
			expect(frame).toMatchObject({ header: true, save: true, dialog: true, overflow: "auto" });
		}
		await labelEdit.getByRole("button", { name: "Cancel", exact: true }).click();
		await labelEdit.waitFor({ state: "hidden" });
	} finally {
		await browser.close();
	}
});
