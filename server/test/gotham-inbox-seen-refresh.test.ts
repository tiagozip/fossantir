import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("refresh uses current Chat seen cursors instead of cached preferences", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-seen-refresh-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {Inbox, useInboxCount} from ${JSON.stringify(resolve(root, "web/gotham/inbox.tsx"))}; function App(){const count=useInboxCount();return <><output aria-label="Unread count">{count}</output><Inbox/></>}; createRoot(document.getElementById("root")).render(<App/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Inbox bundle missing");
		const page = await browser.newPage();
		let seen: Record<string, string> = {};
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "inbox.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" style="height:615px"></div></body></html>' });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader" } });
			if (url.pathname === "/gotham/api/users/me/prefs") return route.fulfill({ json: { muted: [], feedChannels: {}, seen } });
			if (url.pathname === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "dm", kind: "dm", name: "Colleague" }] } });
			if (url.pathname === "/gotham/api/v1/messages") return route.fulfill({ json: { data: [{ id: "one", channel: "dm", author: "colleague", text: "Please review the notes", createdAt: "2026-01-01T00:00:00Z" }] } });
			if (url.pathname === "/gotham/api/people/resolve") return route.fulfill({ json: {} });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		await page.locator(".gx-ib-item.gx-ib-new").waitFor();
		await page.waitForFunction(() => document.querySelector('[aria-label="Unread count"]')?.textContent === "1");
		seen = { dm: "2026-01-02T00:00:00Z" };
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:inbox")));
		await page.waitForFunction(() => document.querySelector('[aria-label="Unread count"]')?.textContent === "0");
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh", exact: true }).click();
		await page.locator(".gx-ib-item:not(.gx-ib-new)").waitFor();
		expect(await page.locator(".gx-ib-item.gx-ib-new").count()).toBe(0);
		expect(await page.getByText("Feed settings unavailable", { exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
