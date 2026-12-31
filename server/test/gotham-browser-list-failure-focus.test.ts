import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps focus on the list control while a save is pending and after it fails", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const gate = Promise.withResolvers<void>();
	let writes = 0;
	let fail = true;
	let withLists = false;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Alpha", body: "Body", annotations: [] }] });
			if (path.startsWith("/gotham/api/v1/lists") && request.method !== "GET") {
				writes++;
				if (writes === 1) await gate.promise;
				if (fail) return new Response("{}", { status: 500 });
				return Response.json({ id: "l2", title: "Made", members: [] });
			}
			if (path === "/gotham/api/v1/lists/l1") return Response.json({ id: "l1", title: "One", members: [] });
			if (path === "/gotham/api/v1/lists") return Response.json({ data: withLists ? [{ id: "l1", title: "One", members: [] }] : [] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const trigger = page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true });
		await trigger.click();
		await page.getByRole("menuitem", { name: "Add all objects to new list" }).click();
		const dialog = page.getByRole("dialog", { name: "New list" });
		const field = dialog.getByRole("textbox", { name: "List name" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "List name");
		await field.fill("Made");
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector(".bp6-dialog-footer .bp6-loading"));
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("List name");
		await page.keyboard.type("ZZ");
		expect(await field.inputValue()).toBe("Made");
		gate.resolve();
		await dialog.getByRole("alert").waitFor();
		await page.waitForTimeout(500);
		expect(await page.evaluate(() => `${document.activeElement?.tagName}/${document.activeElement?.getAttribute("aria-label")}`)).toBe("INPUT/List name");
		fail = false;
		await page.keyboard.press("Enter");
		await dialog.waitFor({ state: "detached" });
		expect(writes).toBe(2);
		withLists = true;
		fail = true;
		await trigger.click();
		await page.getByRole("menuitem", { name: /^Add \d+ .* to list$/ }).click();
		const addDialog = page.getByRole("dialog", { name: "Add to list" });
		const select = addDialog.getByRole("combobox", { name: "List", exact: true });
		await page.waitForFunction(() => document.activeElement?.tagName === "SELECT");
		await select.selectOption("l1");
		await select.focus();
		await page.keyboard.press("Enter");
		await addDialog.getByRole("alert").waitFor();
		await page.waitForTimeout(300);
		expect(await page.evaluate(() => `${document.activeElement?.tagName}/${document.activeElement?.getAttribute("aria-label")}`)).toBe("SELECT/List");
		fail = false;
		await page.keyboard.press("Enter");
		await addDialog.waitFor({ state: "detached" });
		expect(writes).toBe(4);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
