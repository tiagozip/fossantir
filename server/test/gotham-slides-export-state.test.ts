import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a late export failure does not report an error on another deck", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const decks = ["a", "b"].map((id) => ({ id: `deck-${id}`, title: `Briefing ${id.toUpperCase()}`, slides: [{ id: `s-${id}`, kind: "text", title: `Slide ${id.toUpperCase()}`, body: "" }], updatedAt: "2026-01-01T00:00:00Z" }));
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a/export/pptx") { started.resolve(); await release.promise; return new Response("failed", { status: 503 }); }
		const deck = decks.find((item) => path === `/gotham/api/v1/decks/${item.id}`);
		if (deck) return Response.json(deck);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		const exportButton = page.getByRole("button", { name: "Export", exact: true });
		await exportButton.focus();
		await exportButton.press("Enter");
		const powerpoint = page.getByRole("menuitem", { name: "PowerPoint (.pptx)" });
		const pdf = page.getByRole("menuitem", { name: "PDF (.pdf)" });
		const backup = page.getByRole("menuitem", { name: "JSON backup" });
		await page.waitForFunction(() => document.activeElement?.textContent === "PowerPoint (.pptx)", undefined, { timeout: 3000 });
		await page.keyboard.press("ArrowDown");
		expect(await pdf.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		expect(await backup.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await powerpoint.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowUp");
		expect(await backup.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Home");
		expect(await powerpoint.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await powerpoint.waitFor({ state: "hidden" });
		expect(await exportButton.evaluate((node) => node === document.activeElement)).toBe(true);
		await exportButton.press("Enter");
		await powerpoint.click();
		await started.promise;
		await exportButton.press("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent === "JSON backup", undefined, { timeout: 3000 });
		expect(await pdf.getAttribute("aria-disabled")).toBe("true");
		await page.keyboard.press("ArrowDown");
		expect(await backup.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await backup.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Briefing B", exact: true }).click();
		await page.waitForFunction(() => (document.querySelector("#gx-sl-f-title") as HTMLInputElement)?.value === "Slide B");
		await exportButton.click();
		await pdf.waitFor();
		expect(await pdf.getAttribute("aria-disabled")).not.toBe("true");
		expect(await page.getByText("Exporting…").count()).toBe(0);
		await page.keyboard.press("Escape");
		const response = page.waitForResponse((value) => value.url().endsWith("/deck-a/export/pptx"));
		release.resolve();
		expect((await response).status()).toBe(503);
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.getByText("Could not export deck. Try again.").count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-b");
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
