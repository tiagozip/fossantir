import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("ignores Enter during legacy IME composition in the keyword, type, new document and new list fields", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let documentWrites = 0;
	let listWrites = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents" && request.method === "POST") {
				documentWrites++;
				return Response.json({ id: "n", title: "Attempt", body: "", annotations: [] });
			}
			if (path.startsWith("/gotham/api/v1/lists") && request.method !== "GET") {
				listWrites++;
				return Response.json({ id: "l", title: "Made", members: [] });
			}
			if (path === "/gotham/api/v1/lists") return Response.json({ data: [] });
			if (path === "/gotham/api/v1/documents")
				return Response.json({
					data: [
						{ id: "a", title: "Alpha", body: "Body", annotations: [] },
						{ id: "b", title: "Beta", body: "Body", annotations: [] },
					],
				});
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const legacy = (element: Element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		await keyword.focus();
		const cdp = await page.context().newCDPSession(page);
		await cdp.send("Input.imeSetComposition", { text: "beta", selectionStart: 4, selectionEnd: 4 });
		await page.keyboard.press("Enter");
		await page.waitForTimeout(200);
		expect(await page.locator(".gx-br-result").count()).toBe(2);
		await cdp.send("Input.insertText", { text: "beta" });
		await keyword.evaluate(legacy);
		await page.waitForTimeout(300);
		expect(await page.locator(".gx-br-result").count()).toBe(2);
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gx-br-result").length === 1);
		await keyword.fill("");
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gx-br-result").length === 2);

		const types = page.locator(".gx-br-filters .bp6-tag-input input");
		await types.fill("Document");
		await types.evaluate(legacy);
		await page.waitForTimeout(300);
		expect(await page.locator(".gx-br-filters .bp6-tag").count()).toBe(0);
		await page.keyboard.press("Enter");
		await page.locator(".gx-br-filters .bp6-tag").waitFor();
		await page.keyboard.press("Backspace");
		await page.keyboard.press("Backspace");
		await page.waitForFunction(() => !document.querySelector(".gx-br-filters .bp6-tag"));

		await page.getByRole("button", { name: "New document" }).first().click();
		const title = page.getByRole("textbox", { name: "Title" });
		await title.fill("Attempt");
		await title.evaluate(legacy);
		await page.waitForTimeout(400);
		expect(documentWrites).toBe(0);
		await page.keyboard.press("Enter");
		await page.getByRole("dialog", { name: "New document" }).waitFor({ state: "detached" });
		expect(documentWrites).toBe(1);

		await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Add all objects to new list" }).click();
		const name = page.getByRole("textbox", { name: "List name" });
		await name.fill("Made");
		await name.evaluate(legacy);
		await page.waitForTimeout(400);
		expect(listWrites).toBe(0);
		await page.keyboard.press("Enter");
		await page.getByRole("dialog", { name: "New list" }).waitFor({ state: "detached" });
		expect(listWrites).toBe(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
