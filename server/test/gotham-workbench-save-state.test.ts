import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([false, true, "switch"])("failed Workbench autosave retains edits and retries without stealing moved focus: %s", async (moveFocus) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const writes: { cards: { starred?: boolean }[] }[] = [];
	const release = Promise.withResolvers<void>();
	const requested = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards/other") {
			if (request.method === "PUT") return Response.json({}, { status: 503 });
			return Response.json({ id: "other", name: "Other cases", cards: [{ id: "case-2", type: "case", pk: "2", title: "Records request", stage: "intake", priority: 1, checks: [], created: "2025-01-01", log: [] }] });
		}
		if (path === "/gotham/api/v1/boards/board") {
			if (request.method === "PUT") {
				const data = await request.json();
				writes.push(data);
				if (writes.length === 1) return Response.json({}, { status: 503 });
				requested.resolve();
				await release.promise;
				return Response.json({ id: "board", ...data });
			}
			return Response.json({ id: "board", name: "Case review", cards: [{ id: "case-1", type: "case", pk: "1", title: "Permit review", stage: "intake", priority: 1, checks: [], created: "2025-01-01", log: [] }] });
		}
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`http://localhost:${server.port}/?board=board`);
		await page.getByRole("button", { name: /Permit review/ }).click();
		await page.getByRole("button", { name: "Star card", exact: true }).click();
		await page.getByRole("alert").waitFor({ timeout: 5000 });
		expect(writes[0].cards[0].starred).toBe(true);
		expect(await page.getByRole("button", { name: "Unstar card", exact: true }).getAttribute("aria-pressed")).toBe("true");
		await page.getByRole("button", { name: "Retry saving board" }).evaluate((node) => { node.click(); node.click(); });
		await requested.promise;
		expect(writes).toHaveLength(2);
		if (moveFocus === "switch") {
			await page.evaluate(() => { history.pushState(null, "", "?board=other"); dispatchEvent(new PopStateEvent("popstate")); });
			await page.getByRole("button", { name: /Records request/ }).click();
			await page.getByRole("button", { name: "Star card", exact: true }).click();
			const retry = page.getByRole("button", { name: "Retry saving board" });
			await retry.waitFor({ timeout: 5000 });
			await retry.focus();
			release.resolve();
			await page.waitForTimeout(100);
			expect(await retry.evaluate((node) => node === document.activeElement)).toBe(true);
			return;
		}
		const search = page.getByRole("textbox", { name: "Search cards" });
		if (moveFocus) await search.focus();
		else await page.getByRole("button", { name: "Retry saving board" }).focus();
		release.resolve();
		await page.getByRole("alert").waitFor({ state: "hidden", timeout: 5000 });
		await page.waitForTimeout(50);
		expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
		expect(writes[1]).toEqual(writes[0]);
		expect(errors).toEqual([]);
	} finally {
		release.resolve();
		await browser.close();
		await server.stop(true);
	}
});
