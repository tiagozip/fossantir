import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["during", "after"])("a pending draft recovery does not navigate when creation finishes %s presentation", async (timing) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const shared = { id: "shared", title: "Community plan", revision: 0, slides: [{ id: "garden", kind: "text", title: "Garden", body: "Original plan" }], updatedAt: "2026-01-01T00:00:00Z" };
	const copyRequested = Promise.withResolvers<void>();
	const releaseCopy = Promise.withResolvers<void>();
	const deckPath = "/gotham/api/v1/decks";
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === deckPath && req.method === "POST") {
			const draft = await req.json();
			copyRequested.resolve();
			await releaseCopy.promise;
			return Response.json({ ...shared, ...draft, id: "copy" });
		}
		if (path === deckPath) return Response.json({ data: [shared] });
		if (path === `${deckPath}/shared`) return req.method === "PUT" ? Response.json({ errorName: "Gotham:DeckRevisionConflict" }, { status: 409 }) : Response.json(shared);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=shared`);
		await page.locator("#gx-sl-f-body").fill("Plant tomatoes");
		await page.getByRole("button", { name: "Save my draft as a new deck", exact: true }).click();
		await copyRequested.promise;

		await page.getByRole("button", { name: "Present", exact: true }).click();
		const presented = page.locator(".gx-sl-present-frame");
		const band = presented.locator(".gx-sl-band");
		expect(await band.textContent()).toBe(shared.title);
		const exit = page.getByRole("button", { name: "Exit presentation", exact: true });
		if (timing === "after") {
			await exit.click();
			await page.locator("#gx-sl-f-body").waitFor();
		}
		const copied = page.waitForResponse((response) => response.ok() && response.request().method() === "POST" && new URL(response.url()).pathname === deckPath);
		releaseCopy.resolve();
		await (await copied).finished();
		if (timing === "during") {
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			expect(await band.textContent()).toBe(shared.title);
			expect(await presented.locator(".gx-sl-copy p").textContent()).toBe("Plant tomatoes");
			await exit.click();
		}
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		const recovered = page.getByRole("menuitem", { name: "Community plan (recovered draft)", exact: true });
		await recovered.waitFor();
		expect(new URL(page.url()).searchParams.get("deck")).toBe("shared");
		await recovered.click();
		expect(new URL(page.url()).searchParams.get("deck")).toBe("copy");
		expect(await page.locator("#gx-sl-f-body").inputValue()).toBe("Plant tomatoes");
	} finally {
		releaseCopy.resolve();
		await browser.close();
		server.stop(true);
	}
});
