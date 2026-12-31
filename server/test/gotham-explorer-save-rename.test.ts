import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("late save acknowledgments preserve newer shell renames and saving notifies shell route listeners", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-file-context.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	let stored: Record<string, unknown> = { id: "exp-1", title: "Original", objectType: "people", path: [], mode: "exploration", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
	let releasePut: (() => void) | undefined;
	const putStarted = Promise.withResolvers<void>();
	const postStarted = Promise.withResolvers<void>();
	const releasePost = Promise.withResolvers<void>();
	const putTitles: string[] = [];
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } }] });
			if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
			if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example" }], totalCount: "1" });
			if (path === "/gotham/api/v1/explorations" && request.method === "POST") {
				const body = (await request.json()) as Record<string, unknown>;
				const created = { id: "exp-created", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...body };
				postStarted.resolve();
				await releasePost.promise;
				return Response.json(created);
			}
			if (path === "/gotham/api/v1/explorations/exp-1") {
				if (request.method === "GET") return Response.json(stored);
				if (request.method === "PUT") {
					const body = (await request.json()) as Record<string, unknown>;
					putTitles.push(String(body.title ?? ""));
					if (putTitles.length === 1) {
						putStarted.resolve();
						await new Promise<void>((resolve) => {
							releasePut = resolve;
						});
						return Response.json({ ...stored, ...body, title: "Original" });
					}
					stored = { ...stored, ...body };
					return Response.json(stored);
				}
			}
			if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
		await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 15_000 });
		const routeEvents = await page.evaluateHandle(() => {
			const seen: string[] = [];
			addEventListener("gotham:route", () => seen.push(location.search));
			return seen;
		});
		const query = page.getByRole("textbox", { name: "Search properties", exact: true });
		await query.fill("Example");
		await page.getByRole("button", { name: "Save as", exact: true }).click();
		await page.getByRole("textbox", { name: "Exploration name" }).fill("Created exploration");
		await page.getByRole("button", { name: "Save exploration", exact: true }).click();
		await postStarted.promise;
		await query.evaluate((node: HTMLInputElement) => {
			Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(node, "");
			node.dispatchEvent(new Event("input", { bubbles: true }));
		});
		releasePost.resolve();
		await page.waitForFunction(() => new URLSearchParams(location.search).get("exploration") === "exp-created", undefined, { timeout: 10_000 });
		expect(await query.inputValue()).toBe("");
		expect(await routeEvents.jsonValue()).toContain("?type=people&exploration=exp-created");

		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?exploration=exp-1`);
		await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 15_000 });
		expect(await page.locator(".gx-xp-title").innerText()).toBe("Original");

		await page.getByRole("button", { name: "Save", exact: true }).click();
		const nameInput = page.getByRole("textbox", { name: "Exploration name" });
		await nameInput.fill("Draft list name");
		await page.getByRole("button", { name: "Simulate shell rename" }).evaluate((el: HTMLElement) => el.click());
		expect(await nameInput.inputValue()).toBe("Draft list name");
		await page.keyboard.press("Escape");

		stored = { ...stored, title: "Renamed in shell" };
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await nameInput.fill("Stale save title");
		await page.getByRole("button", { name: "Save exploration", exact: true }).click();
		await putStarted.promise;
		await nameInput.fill("Newer name draft");
		await page.getByRole("button", { name: "Simulate shell rename" }).evaluate((el: HTMLElement) => el.click());
		expect(await page.locator(".gx-xp-title").innerText()).toBe("Renamed in shell");
		releasePut?.();
		await page.waitForFunction(() => !document.querySelector('.gx-xp-save button.bp6-loading'), undefined, { timeout: 10_000 });
		expect(await nameInput.isVisible()).toBe(true);
		expect(await nameInput.inputValue()).toBe("Newer name draft");
		expect(await page.locator(".gx-xp-title").innerText()).toBe("Renamed in shell");
		await page.getByRole("button", { name: "Save exploration", exact: true }).click();
		await page.locator(".gx-xp-save").waitFor({ state: "hidden", timeout: 10_000 });
		expect(putTitles).toEqual(["Stale save title", "Newer name draft"]);

		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people&q=Example`);
		const clearQuery = page.getByRole("textbox", { name: "Search properties", exact: true });
		await clearQuery.waitFor({ timeout: 15_000 });
		expect(await clearQuery.inputValue()).toBe("Example");
		await page.getByRole("button", { name: "Clear search", exact: true }).click();
		expect(new URL(page.url()).searchParams.has("q")).toBe(false);
		await page.reload();
		await clearQuery.waitFor({ timeout: 15_000 });
		expect(await clearQuery.inputValue()).toBe("");
	} finally {
		releasePost.resolve();
		releasePut?.();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
