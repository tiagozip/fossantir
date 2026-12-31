import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("export downloads the current deck with its latest edited slide", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Harbor / overview", slides: [{ id: "s1", kind: "text", title: "Before", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	let failSave = true;
	let exports = 0;
	let exportStarted = Promise.withResolvers<void>();
	let releaseExport = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") {
				if (failSave) return new Response("unavailable", { status: 503 });
				Object.assign(deck, await req.json());
			}
			return Response.json(deck);
		}
		if (path === "/gotham/api/v1/decks/deck-a/export/pptx") {
			exports++;
			exportStarted.resolve();
			await releaseExport.promise;
			return new Response(JSON.stringify(deck), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.presentationml.presentation" } });
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/?deck=deck-a`);
		const readonlyPending = page.waitForEvent("download");
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await page.getByRole("menuitem", { name: "PowerPoint (.pptx)" }).click();
		releaseExport.resolve();
		expect((await readonlyPending).suggestedFilename()).toBe("Harbor - overview.pptx");
		expect(exports).toBe(1);
		exportStarted = Promise.withResolvers<void>();
		releaseExport = Promise.withResolvers<void>();
		await page.locator("#gx-sl-f-title").fill("After edit");
		const pending = page.waitForEvent("download");
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await page.getByRole("menuitem", { name: "JSON backup" }).click();
		const download = await pending;
		expect(download.suggestedFilename()).toBe("Harbor - overview.json");
		const content = await Bun.file(await download.path()).json();
		expect(content.slides[0].title).toBe("After edit");
		failSave = true;
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await page.getByRole("menuitem", { name: "PowerPoint (.pptx)" }).click();
		await page.getByText("Could not export deck. Try again.").waitFor();
		expect(await page.getByRole("alert").filter({ hasText: "Could not export deck. Try again." }).isVisible()).toBe(true);
		const saveError = page.getByRole("alert").filter({ hasText: "Could not save changes." });
		expect(await saveError.isVisible()).toBe(true);
		expect(await saveError.getByRole("button", { name: "Retry Save", exact: true }).isVisible()).toBe(true);
		expect(await page.getByRole("button", { name: "Save", exact: true }).getAttribute("aria-describedby")).toBe("gx-sl-save-help");
		expect(exports).toBe(1);
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("After edit");
		failSave = false;
		const retried = page.waitForEvent("download");
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await page.getByRole("menuitem", { name: "PowerPoint (.pptx)" }).click();
		await exportStarted.promise;
		expect(await page.getByText("Could not export deck. Try again.").count()).toBe(0);
		expect(await saveError.count()).toBe(0);
		await page.getByRole("button", { name: "Export", exact: true }).click();
		expect(await page.getByRole("menuitem", { name: /PowerPoint/ }).getAttribute("aria-disabled")).toBe("true");
		expect(await page.getByText("Exporting…").isVisible()).toBe(true);
		releaseExport.resolve();
		const powerpoint = await retried;
		expect(powerpoint.suggestedFilename()).toBe("Harbor - overview.pptx");
		expect(exports).toBe(2);
		expect(deck.slides[0].title).toBe("After edit");
	} finally {
		releaseExport.resolve();
		await browser.close();
		server.stop(true);
	}
});
