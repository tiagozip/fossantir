import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("dossier load failure offers retry and recovers without reloading", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const origin = `http://localhost:${server.port}`;
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	const gate = Promise.withResolvers<void>();
	const stale = Promise.withResolvers<void>();
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		const endpoint = "**/gotham/api/v1/dossiers/load-me";
		await page.route(endpoint, (route) => route.fulfill({ status: 503 }));
		await page.goto(`${origin}/workspace/dossier?dossier=load-me`);
		await page.getByText("Could not load dossier", { exact: true }).waitFor();
		expect(await page.getByRole("status", { name: "Loading dossier", exact: true }).count()).toBe(0);
		await page.unroute(endpoint);
		await page.route(endpoint, async (route) => {
			await gate.promise;
			await route.fulfill({ json: { id: "load-me", title: "Recovered dossier", content: [{ type: "p", spans: [{ text: "Recovered content" }] }], updatedAt: "2026-01-01T12:00:00Z" } });
		});
		await page.evaluate(() => {
			window.addEventListener("popstate", () => {
				document.body.dataset.retryNavigation = "true";
			}, { once: true });
		});
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByRole("status", { name: "Loading dossier", exact: true }).waitFor();
		gate.resolve();
		await page.getByLabel("Dossier text", { exact: true }).waitFor();
		expect(await page.getByLabel("Dossier text", { exact: true }).textContent()).toBe("Recovered content");
		expect(new URL(page.url()).searchParams.get("dossier")).toBe("load-me");
		expect(await page.locator("body").getAttribute("data-retry-navigation")).toBeNull();
		await page.unroute(endpoint);
		await page.route(endpoint, (route) => route.fulfill({ status: 404 }));
		await page.reload();
		await page.getByText("Could not load dossier", { exact: true }).waitFor();
		await page.getByRole("button", { name: "All dossiers", exact: true }).click();
		await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
		expect(new URL(page.url()).searchParams.has("dossier")).toBe(false);
		await page.route("**/gotham/api/v1/dossiers/stale", async (route) => {
			await stale.promise;
			await route.fulfill({ status: 503 });
		});
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/dossier?dossier=stale");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("status", { name: "Loading dossier", exact: true }).waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/dossier");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
		const staleResponse = page.waitForResponse((response) => response.url().endsWith("/dossiers/stale"));
		stale.resolve();
		await staleResponse;
		expect(await page.getByText("Could not load dossier", { exact: true }).count()).toBe(0);
	} finally {
		gate.resolve();
		stale.resolve();
		await browser?.close();
		await server.stop(true);
	}
});
