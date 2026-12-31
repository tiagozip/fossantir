import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("empty link definitions distinguish an existing object from a missing or unavailable one", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-empty-links-"));
	const browser = await chromium.launch();
	let release = () => {};
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {InboxWatch} from ${JSON.stringify(resolve(root, "web/gotham/inbox-watch.tsx"))}; const event={key:"one",title:"Airport updated",at:"2026-01-01",object:{type:"airports",pk:"undefined"},before:{city:"Old"},after:{city:"New"}}; createRoot(document.getElementById("root")).render(<InboxWatch event={event} events={[event]}/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Watch bundle missing");
		const page = await browser.newPage();
		let objectStatus = 200;
		let objectResponse: unknown = { __apiName: "airports", __primaryKey: "undefined" };
		let objectRequests = 0;
		let hold: Promise<void> | undefined;
		let started = () => {};
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "inbox.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (url.pathname.endsWith("/objects/airports/undefined")) {
				objectRequests++;
				const status = objectStatus;
				const json = objectResponse;
				started();
				await hold;
				return route.fulfill({ status, json });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const links = page.getByRole("tab", { name: "Linked objects" });
		const properties = page.getByRole("tab", { name: "Properties" });
		await links.click();
		await page.getByText("No linked objects.", { exact: true }).waitFor();
		expect(objectRequests).toBe(1);
		objectStatus = 404;
		await properties.click();
		await links.click();
		await page.getByText("This object is no longer available. Current linked objects are unavailable.", { exact: true }).waitFor({ timeout: 3000 });
		expect(await page.getByText("No linked objects.", { exact: true }).count()).toBe(0);
		objectStatus = 503;
		await properties.click();
		await links.click();
		await page.getByRole("alert").filter({ hasText: "Linked objects unavailable" }).waitFor({ timeout: 3000 });
		objectStatus = 200;
		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByText("No linked objects.", { exact: true }).waitFor();
		for (const invalid of [{}, { data: [] }, { __apiName: "airports", __primaryKey: "OTHER" }, { __apiName: "flights", __primaryKey: "undefined" }, { __apiName: "airports", __primaryKey: ["undefined"] }]) {
			objectResponse = invalid;
			await properties.click();
			await links.click();
			await page.getByRole("alert").filter({ hasText: "Linked objects unavailable" }).waitFor({ timeout: 3000 });
			expect(await page.getByText("No linked objects.", { exact: true }).count()).toBe(0);
		}
		objectResponse = { __apiName: "airports", __primaryKey: "undefined" };
		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByText("No linked objects.", { exact: true }).waitFor();
		expect(objectRequests).toBe(10);
		for (const status of [404, 503, 200]) {
			objectStatus = status;
			hold = new Promise<void>((resolve) => { release = resolve; });
			const requested = new Promise<void>((resolve) => { started = resolve; });
			await properties.click();
			await links.click();
			await requested;
			await page.getByRole("status", { name: "Loading linked objects" }).waitFor();
			await properties.click();
			release();
			await page.waitForTimeout(100);
			expect(await properties.getAttribute("aria-selected")).toBe("true");
			expect(await page.getByRole("alert").count()).toBe(0);
			expect(await page.getByRole("table", { name: "Property changes" }).isVisible()).toBe(true);
			hold = undefined;
			objectStatus = 200;
			await links.click();
			await page.getByText("No linked objects.", { exact: true }).waitFor();
		}
		expect(objectRequests).toBe(16);
	} finally {
		release();
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
});
