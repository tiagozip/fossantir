import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { pauseSoon } from "./clock-pause";

test("dismissed Slides menus cannot activate commands on key release", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(built.success).toBe(true);
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/slides.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [{ id: "s0", kind: "text", title: "Overview", body: "Notes" }] };
	let writes = 0;
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (request.method !== "GET") writes++;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.clock.install();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		for (const [name, item] of [["Decks", "Delete deck"], ["Export", "PowerPoint (.pptx)"]] as const) {
			const trigger = page.getByRole("button", { name, exact: true });
			await trigger.click();
			const command = page.getByRole("menuitem", { name: item, exact: true });
			await command.focus();
			await pauseSoon(page);
			await page.keyboard.press("Escape");
			await page.keyboard.down("Enter");
			await page.keyboard.up("Enter");
			expect(await page.getByRole("alertdialog").count()).toBe(0);
			expect(writes).toBe(0);
			await page.clock.resume();
			await page.keyboard.press("Escape");
			await page.waitForTimeout(350);
			await trigger.focus();
			await page.keyboard.down("Space");
			await command.waitFor();
			await command.focus();
			await pauseSoon(page);
			await page.keyboard.press("Escape");
			await page.keyboard.up("Space");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			expect(await page.getByRole("alertdialog").count()).toBe(0);
			expect(writes).toBe(0);
			await page.clock.resume();
			await page.waitForTimeout(350);
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		}
		const picker = page.getByRole("button", { name: "Add object slide", exact: true });
		await picker.focus();
		await page.keyboard.down("Space");
		const search = page.getByPlaceholder("Search objects");
		await search.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "Search objects");
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		expect(await picker.getAttribute("aria-expanded")).toBe("false");
		expect(writes).toBe(0);
		await page.clock.resume();
		await page.waitForTimeout(350);
		expect(await picker.getAttribute("aria-expanded")).toBe("false");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
