import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("moves focus into the list picker once lists load, without stealing an intentional focus move", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let lists: unknown[] = [{ id: "l1", title: "List one", members: [] }];
	let hold: Promise<void> | undefined;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Alpha", body: "Body text", annotations: [] }] });
			if (path === "/gotham/api/v1/lists") {
				if (hold) await hold;
				return Response.json({ data: lists });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const bulk = page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true });
		const open = async (name: string | RegExp) => {
			await bulk.focus();
			await page.keyboard.press("Enter");
			const item = page.getByRole("menuitem", { name });
			await item.waitFor();
			await page.waitForTimeout(350);
			await item.focus();
			await page.keyboard.press("Enter");
		};
		for (const [name, dialogName] of [[/^Add \d+ .* to list$/, "Add to list"], ["Remove from list", "Remove from list"]] as const) {
			await open(name);
			const dialog = page.getByRole("dialog", { name: dialogName });
			const select = dialog.getByRole("combobox", { name: "List", exact: true });
			await select.waitFor();
			await page.waitForFunction(() => document.activeElement?.tagName === "SELECT" && !!document.activeElement.closest("[role=dialog]"));
			await page.keyboard.press("Escape");
			await dialog.waitFor({ state: "detached" });
		}
		lists = [];
		await open(/^Add \d+ .* to list$/);
		const empty = page.getByRole("dialog", { name: "Add to list" });
		await empty.getByText("No lists yet.").waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "New list");
		await page.keyboard.press("Escape");
		await empty.waitFor({ state: "detached" });

		lists = [{ id: "l1", title: "List one", members: [] }];
		const release = Promise.withResolvers<void>();
		hold = release.promise;
		await open(/^Add \d+ .* to list$/);
		const held = page.getByRole("dialog", { name: "Add to list" });
		await held.getByRole("status", { name: "Loading lists" }).waitFor();
		await held.getByRole("button", { name: "Cancel", exact: true }).focus();
		release.resolve();
		hold = undefined;
		await held.getByRole("combobox", { name: "List", exact: true }).waitFor();
		await page.waitForTimeout(300);
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Cancel");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
