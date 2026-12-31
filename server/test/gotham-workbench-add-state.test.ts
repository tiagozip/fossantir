import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["retry", "escape", "clear", "blur", "select", "select-away", "composition", "select-composition"])("Add card search state handles %s", async (scenario) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const request = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let reads = 0;
	const server = Bun.serve({
		port: 0,
		fetch: async (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards: [] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path.endsWith("/objects/case")) {
				reads++;
				if (reads === 1) {
					request.resolve();
					await release.promise;
					if (!scenario.startsWith("select")) return Response.json({}, { status: 503 });
				}
				return Response.json({ data: scenario.startsWith("select") ? [{ __apiName: "case", __primaryKey: "permit-1", title: "Permit review" }] : [] });
			}
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		await page.getByRole("button", { name: "Add card" }).first().click();
		const input = page.getByRole("combobox", { name: "Search objects to add" });
		await input.fill("Permit");
		await request.promise;
		const loading = page.getByRole("status", { name: "Searching objects" });
		await loading.waitFor({ timeout: 5000 });
		if (scenario === "composition") {
			for (const legacy of [false, true]) {
				const unhandled = await input.evaluate((node, legacy) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true })), legacy);
				await page.waitForTimeout(400);
				expect(unhandled).toBe(true);
				expect(await input.count()).toBe(1);
				expect(await input.inputValue()).toBe("Permit");
				expect(await loading.count()).toBe(1);
			}
			release.resolve();
			await page.getByText("Could not search objects", { exact: true }).waitFor({ timeout: 5000 });
			await input.press("Escape");
			await input.waitFor({ state: "detached" });
			return;
		}
		if (scenario.startsWith("select")) {
			release.resolve();
			await page.getByRole("option", { name: /Permit review/ }).waitFor({ timeout: 5000 });
			if (scenario === "select-composition") {
				for (const legacy of [false, true]) {
					for (const key of ["ArrowDown", "ArrowUp", "Enter"]) {
						const unhandled = await input.evaluate((node, { legacy, key }) => node.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true })), { legacy, key });
						expect(unhandled).toBe(true);
						expect(await page.locator("[data-card-id]").count()).toBe(0);
						expect(await input.inputValue()).toBe("Permit");
					}
				}
			}
			await input.press("Enter");
			await page.getByRole("button", { name: "Close details" }).waitFor({ timeout: 5000 });
			const search = page.getByRole("textbox", { name: "Search cards" });
			if (scenario === "select-away") await search.focus();
			await page.waitForTimeout(400);
			if (scenario === "select-away") expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
			else expect(await page.evaluate(() => document.activeElement?.getAttribute("data-card-id"))).not.toBeNull();
			return;
		}
		if (scenario !== "retry") {
			if (scenario === "escape") await input.press("Escape");
			if (scenario === "clear") await input.fill("");
			if (scenario === "blur") await page.getByRole("button", { name: "Browse in Object Explorer" }).focus();
			release.resolve();
			await page.waitForLoadState("networkidle");
			expect(await loading.count()).toBe(0);
			expect(await page.getByText("Could not search objects", { exact: true }).count()).toBe(0);
			expect(await page.getByRole("button", { name: "Retry object search" }).count()).toBe(0);
			return;
		}
		release.resolve();
		await page.getByText("Could not search objects", { exact: true }).waitFor({ timeout: 5000 });
		const retry = page.getByRole("button", { name: "Retry object search" });
		await retry.press("Enter");
		await page.getByText("No matching objects", { exact: true }).waitFor({ timeout: 5000 });
		expect(reads).toBe(2);
		expect(await input.evaluate((node) => node === document.activeElement)).toBe(true);
		await input.fill("");
		expect(await page.getByText("No matching objects", { exact: true }).count()).toBe(0);
	} finally {
		release.resolve();
		await browser.close();
		await server.stop(true);
	}
});
