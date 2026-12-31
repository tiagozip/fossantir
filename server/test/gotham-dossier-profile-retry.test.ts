import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["recover", "navigate", "focus elsewhere", "failure"] as const)("retries an unavailable object profile without losing focus: %s", async (scenario) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const pending = Promise.withResolvers<void>();
	const responded = Promise.withResolvers<void>();
	let profileReads = 0;
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path.endsWith("/objects/thing/example")) {
					if (++profileReads === 1) return Response.json({}, { status: 503 });
				if (profileReads === 2) {
					await pending.promise;
					responded.resolve();
				}
				if (scenario === "failure") return Response.json({}, { status: 503 });
				return Response.json({ __apiName: "thing", __primaryKey: "example", description: "Recovered property" });
			}
			if (path.endsWith("/objects/thing/newer")) return Response.json({ __apiName: "thing", __primaryKey: "newer", description: "Newer profile property" });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html><body><button type="button">Outside profile</button><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		const url = `http://localhost:${server.port}/workspace/dossier?object=thing/example`;
		await page.goto(url);
		await page.getByText("Could not load object", { exact: true }).waitFor({ timeout: 5000 });
		await page.getByRole("button", { name: "Retry", exact: true }).press("Enter", { timeout: 5000 });
		const loading = page.getByRole("status", { name: "Loading object" });
		await loading.waitFor();
		expect(await loading.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(page.url()).toBe(url);
		expect(await page.getByText("Could not load object").count()).toBe(0);
		const outside = page.getByRole("button", { name: "Outside profile" });
		if (scenario === "focus elsewhere") await outside.focus();
		if (scenario === "navigate") {
			await page.evaluate(() => {
				history.pushState(null, "", "/workspace/dossier?object=thing/newer");
				dispatchEvent(new PopStateEvent("popstate"));
			});
			await page.getByText("Newer profile property", { exact: true }).waitFor();
		}
		pending.resolve();
		await responded.promise;
		if (scenario === "navigate") {
			await page.waitForTimeout(50);
			expect(await page.getByText("Newer profile property", { exact: true }).isVisible()).toBe(true);
			expect(await page.getByText("Recovered property", { exact: true }).count()).toBe(0);
			await page.evaluate(() => {
				document.addEventListener("focusin", () => { document.body.dataset.unexpectedFocus = "true"; });
			});
			await page.goBack();
			await page.getByText("Recovered property", { exact: true }).waitFor();
			expect(await page.locator("body").getAttribute("data-unexpected-focus")).toBeNull();
		} else if (scenario === "failure") {
			const retry = page.getByRole("button", { name: "Retry", exact: true });
			await retry.waitFor();
			expect(await retry.evaluate((element) => element === document.activeElement)).toBe(true);
		} else {
			await page.getByText("Recovered property", { exact: true }).waitFor();
			const target = scenario === "focus elsewhere" ? outside : page.locator(".gx-ov-head h1");
			expect(await target.evaluate((element) => element === document.activeElement)).toBe(true);
		}
		expect(profileReads).toBe(scenario === "navigate" ? 3 : 2);
	} finally {
		pending.resolve();
		await browser?.close();
		await server.stop(true);
	}
});
