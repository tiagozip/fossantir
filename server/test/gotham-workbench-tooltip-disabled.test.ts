import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("an Archive tooltip whose control is disabled during the hover delay does not linger", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const gotham = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const card = { id: "case-0", type: "case", pk: "0", title: "Permit review", stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2025-10-20T12:00:00Z", log: [] };
	const server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(blueprint + gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards: [card] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		const archive = page.getByRole("button", { name: "Archive selected card", exact: true });
		await archive.waitFor();
		await page.getByRole("button", { name: /Permit review/ }).click();
		await page.getByRole("button", { name: "Close details", exact: true }).waitFor();
		expect(await archive.isEnabled()).toBe(true);
		const box = await archive.boundingBox();
		if (!box) throw new Error("archive has no box");
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Close details", exact: true }).waitFor({ state: "detached" });
		expect(await archive.isDisabled()).toBe(true);
		await page.waitForTimeout(1200);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		await page.getByRole("button", { name: /Permit review/ }).click();
		await page.getByRole("button", { name: "Close details", exact: true }).waitFor();
		expect(await archive.isEnabled()).toBe(true);
		await page.waitForTimeout(700);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		await page.mouse.move(5, 5);
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.locator(".bp6-tooltip").filter({ hasText: "Archive selected card" }).waitFor({ timeout: 5000 });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
