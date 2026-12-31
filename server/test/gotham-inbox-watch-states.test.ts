import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("linked-object retry announces loading and preserves keyboard focus on recovery", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-watch-states-"));
	const browser = await chromium.launch();
	let release = () => {};
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {InboxWatch} from ${JSON.stringify(resolve(root, "web/gotham/inbox-watch.tsx"))}; const event={key:"one",title:"Airport updated",at:"2026-01-01",object:{type:"airports",pk:"LHR"},before:{city:"Old"},after:{city:"New"}}; createRoot(document.getElementById("root")).render(<InboxWatch event={event} events={[event]}/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Watch bundle missing");
		const page = await browser.newPage();
		let failing = true;
		let pending = false;
		const hold = new Promise<void>((resolve) => { release = resolve; });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "inbox.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (url.pathname.endsWith("outgoingLinkTypes")) {
				if (pending) await hold;
				return route.fulfill({ status: failing ? 503 : 200, json: { data: [] } });
			}
			if (url.pathname.endsWith("/objects/airports/LHR")) return route.fulfill({ json: { __apiName: "airports", __primaryKey: "LHR" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const properties = page.getByRole("tab", { name: "Properties" });
		const history = page.getByRole("tab", { name: "History (1)" });
		expect(await properties.getAttribute("aria-selected")).toBe("true");
		const summary = page.locator(".gx-ib-watch-object > summary");
		await summary.focus();
		await page.keyboard.press("Tab");
		const openObject = page.getByRole("link", { name: "Open object" });
		expect(await openObject.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await openObject.evaluate((element) => [getComputedStyle(element).outlineStyle, getComputedStyle(element).outlineColor])).toEqual(["solid", "rgb(138, 187, 255)"]);
		await page.keyboard.press("Shift+Tab");
		expect(await summary.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await summary.evaluate((element) => [getComputedStyle(element).outlineStyle, getComputedStyle(element).outlineColor])).toEqual(["solid", "rgb(138, 187, 255)"]);
		await properties.focus();
		await page.keyboard.press("ArrowRight");
		expect(await history.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await properties.getAttribute("aria-selected")).toBe("true");
		await page.keyboard.press("Enter");
		expect(await history.getAttribute("aria-selected")).toBe("true");
		expect(await history.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(146, 185, 225)");
		expect(await page.locator(".gx-ib-watch .bp6-tab-indicator").evaluate((element) => [getComputedStyle(element).backgroundColor, getComputedStyle(element).height])).toEqual(["rgb(146, 185, 225)", "2px"]);
		for (const scheme of ["dark", "light"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme: scheme });
			expect(await page.locator(".gx-ib-watch .bp6-tab-indicator").evaluate((element, selected) => getComputedStyle(element).backgroundColor === getComputedStyle(selected as Element).color, await history.elementHandle())).toBe(true);
			expect(await history.evaluate((element, peer) => getComputedStyle(element).color !== getComputedStyle(peer as Element).color, await properties.elementHandle())).toBe(true);
			const filterHistory = page.getByLabel("Filter history");
			await filterHistory.focus();
			await page.keyboard.press("Tab");
			await page.keyboard.press("Shift+Tab");
			expect(await filterHistory.evaluate((element) => [getComputedStyle(element).outlineStyle, getComputedStyle(element).outlineWidth])).toEqual(["solid", "2px"]);
		}
		await history.focus();
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
		expect(await history.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(146, 185, 225)");
		expect(await page.locator(".gx-ib-watch .bp6-tab-indicator").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(146, 185, 225)");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Enter");
		expect(await page.getByRole("tab", { name: "Linked objects" }).getAttribute("aria-selected")).toBe("true");
		const retry = page.getByRole("button", { name: "Try again" });
		await retry.waitFor();
		expect(await page.getByRole("alert").filter({ hasText: "Linked objects unavailable" }).count()).toBe(1);
		await retry.focus();
		await retry.press("Enter");
		await retry.waitFor();
		expect(await page.getByRole("tab", { name: "Linked objects" }).evaluate((element) => element === document.activeElement)).toBe(true);
		pending = true;
		failing = false;
		await retry.focus();
		await retry.press("Enter");
		await page.getByRole("status", { name: "Loading linked objects" }).waitFor({ timeout: 3000 });
		expect(await page.getByRole("tab", { name: "Linked objects" }).evaluate((element) => element === document.activeElement)).toBe(true);
		release();
		await page.getByText("No linked objects.", { exact: true }).waitFor();
		expect(await page.getByRole("tab", { name: "Linked objects" }).evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		release();
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
