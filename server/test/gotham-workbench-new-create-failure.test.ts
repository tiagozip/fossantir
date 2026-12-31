import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([false, true])("New board reports a failed create and allows another attempt (edit=%s)", async (edit) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	let creates = 0;
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const card = { id: "case", title: "Library access", type: "case", pk: "case", stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] };
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards" && request.method === "POST") {
			if (++creates === 1) {
				requested.resolve();
				await release.promise;
				return new Response("unavailable", { status: 503 });
			}
			return Response.json({ id: "new", name: "Untitled board", cards: [] });
		}
		if (path === "/gotham/api/v1/boards/one") return Response.json({ id: "one", name: "Cases", cards: [card] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/?board=one`);
		await page.getByRole("button", { name: /Library access/ }).click();
		const create = () => page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await create();
		await requested.promise;
		if (edit) await page.getByRole("button", { name: "Star card", exact: true }).click();
		release.resolve();
		await page.getByText("Could not create board", { exact: true }).waitFor({ timeout: 5000 });
		expect(new URL(page.url()).searchParams.get("board")).toBe("one");
		expect(await page.locator(".gx-wb-panel-bar").innerText()).toContain("Library access");
		if (!edit) {
			await page.waitForTimeout(500);
			await create();
			await page.getByText("No cards", { exact: true }).waitFor({ timeout: 5000 });
			expect(creates).toBe(2);
			await page.getByText("Could not create board", { exact: true }).waitFor({ state: "detached", timeout: 5000 });
			expect(await page.getByText("Could not create board", { exact: true }).count()).toBe(0);
		} else {
			expect(await page.getByRole("button", { name: "Unstar card", exact: true }).count()).toBe(1);
		}
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
}, 120_000);
