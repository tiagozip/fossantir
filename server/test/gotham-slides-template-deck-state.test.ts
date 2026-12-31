import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { civilianTemplate } from "../../web/gotham/slides-template";

test("template definition draft and validation state belong to the open deck", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const decks = ["Original briefing", "Recovered briefing"].map((title, index) => ({
		id: `deck-${index}`,
		title,
		slides: [{ id: "shared-slide-id", kind: "text", title: "Overview", body: "Notes", template: { definition: { ...civilianTemplate(), name: `${title} template` }, values: { summary: `${title} summary` } } }],
	}));
	const writes: string[] = [];
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (request.method !== "GET") writes.push(`${request.method} ${path}`);
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
		const deck = decks.find((item) => path === `/gotham/api/v1/decks/${item.id}`);
		if (deck) return Response.json(deck);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-0`);
		await page.getByLabel(/Summary/).waitFor();
		await page.getByText("Template definition", { exact: true }).click();
		await page.getByLabel("Template JSON").fill("unfinished original definition");
		await page.getByRole("button", { name: "Apply template definition", exact: true }).click();
		await page.locator(".gx-sl-conditional-editor [role=alert]").waitFor();
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Recovered briefing", exact: true }).click();
		await page.waitForFunction(() => (document.querySelector('.gx-sl-conditional-editor textarea') as HTMLTextAreaElement)?.value === "Recovered briefing summary");
		expect(await page.locator(".gx-sl-conditional-editor [role=alert]").count()).toBe(0);
		expect(await page.locator(".gx-sl-conditional-editor details").evaluate((node) => (node as HTMLDetailsElement).open)).toBe(false);
		await page.getByText("Template definition", { exact: true }).click();
		expect(JSON.parse(await page.getByLabel("Template JSON").inputValue()).name).toBe("Recovered briefing template");
		expect(await page.getByLabel(/Summary/).inputValue()).toBe("Recovered briefing summary");
		expect(writes).toEqual([]);
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Original briefing", exact: true }).click();
		await page.waitForFunction(() => (document.querySelector('.gx-sl-conditional-editor textarea') as HTMLTextAreaElement)?.value === "Original briefing summary");
		expect(await page.locator(".gx-sl-conditional-editor [role=alert]").count()).toBe(0);
		await page.getByText("Template definition", { exact: true }).click();
		expect(JSON.parse(await page.getByLabel("Template JSON").inputValue()).name).toBe("Original briefing template");
		expect(writes).toEqual([]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
