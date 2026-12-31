import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["retry", "navigate", "hash", "retry-focus", "Profile", "Links", "profile-focus-away", "clear-filter-focus", "switch-failure", "switch-loading", "switch-back", "archive-focus", "archive-next", "archive-list-next", "stage-focus"])("handles a pending starter board: %s", async (scenario) => {
	const archiveScenario = scenario.startsWith("archive-");
	const focusAway = scenario === "profile-focus-away";
	const detailTab = scenario === "Links" ? "Links" : scenario === "Profile" || focusAway ? "Profile" : undefined;
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	let reads = 0;
	const writes: unknown[] = [];
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/boards" && request.method === "POST") {
				const board = await request.json();
				writes.push(board);
				return Response.json({ id: "case-board", ...board });
			}
			if (path === "/gotham/api/v1/boards/slow-board") {
				requested.resolve();
				await release.promise;
				return Response.json({ id: "slow-board", name: "Slow case board", cards: [] });
			}
			if (path === "/gotham/api/v1/boards/broken-board") {
				if (++reads === 1) return Response.json({}, { status: 503 });
				return Response.json({ id: "broken-board", name: "Recovered case board", cards: [] });
			}
			if (path === "/gotham/api/v1/boards/retry-board") {
				reads++;
				if (reads < 3) return Response.json({}, { status: 503 });
				return Response.json({ id: "retry-board", name: "Recovered board", cards: [] });
			}
			if (path === "/gotham/api/v1/boards/filter-board") return Response.json({ id: "filter-board", name: "Case review", cards: (archiveScenario && scenario !== "archive-focus" ? ["Permit review", "Records request"] : ["Permit review"]).map((title, index) => ({ id: `case-${index + 1}`, title, type: "case", pk: String(index + 1), stage: "intake", priority: 1, created: "2025-01-01", checks: [], log: [] })) });
			if (path === "/gotham/api/v1/boards/detail-board") return Response.json({ id: "detail-board", name: "Case review", cards: [{ id: "case-1", title: "Permit review", type: "case", pk: "1", stage: "intake", priority: 1, created: "2025-01-01", checks: [], log: [] }] });
			if (path.endsWith("/objects/case/1") || path.endsWith("/objectTypes/case/outgoingLinkTypes")) {
				if (++reads <= 2) {
					if (focusAway && reads === 2) await release.promise;
					return Response.json({}, { status: 503 });
				}
				return Response.json(path.endsWith("/outgoingLinkTypes") ? { data: [] } : { __apiName: "case", __primaryKey: "1" });
			}
			if (path === "/gotham/api/v1/boards/saved-case-board") return Response.json({ id: "saved-case-board", name: "Case review", cards: [] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "inv_people", displayName: "Contact", properties: {} }] });
			if (path.endsWith("/objects/inv_people")) {
				if (++reads === 1) {
					if (scenario === "retry") return Response.json({}, { status: 503 });
					requested.resolve();
					await release.promise;
				}
				return Response.json({ data: [{ __apiName: "inv_people", __primaryKey: "contact-1", __title: "Permit contact" }] });
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html><body data-demo="1"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench${detailTab ? "?board=detail-board" : scenario === "retry-focus" ? "?board=retry-board" : scenario === "clear-filter-focus" || scenario === "switch-failure" || scenario === "switch-loading" || scenario === "switch-back" || archiveScenario || scenario === "stage-focus" ? "?board=filter-board" : ""}`);
		if (scenario === "stage-focus") {
			const collapse = page.getByRole("button", { name: "Collapse Intake" });
			await collapse.focus();
			await page.keyboard.press("Enter");
			const expand = page.getByRole("button", { name: "Expand Intake" });
			await expand.waitFor({ timeout: 5000 });
			expect(await expand.evaluate((node) => node === document.activeElement)).toBe(true);
			await page.keyboard.press("Enter");
			await collapse.waitFor({ timeout: 5000 });
			expect(await collapse.evaluate((node) => node === document.activeElement)).toBe(true);
			return;
		}
		if (archiveScenario) {
			if (scenario === "archive-list-next") {
				await page.getByRole("button", { name: "List view" }).click();
				await page.locator(".gx-wb-list tr[data-card-id='case-1']").click();
			} else await page.getByRole("button", { name: /Permit review/ }).click();
			const archive = page.getByRole("button", { name: "Archive selected card" });
			await archive.focus();
			await page.keyboard.press("Enter");
			if (scenario !== "archive-focus") {
				await page.waitForFunction(() => document.activeElement?.getAttribute("data-card-id") === "case-2");
				expect(await page.evaluate(() => document.activeElement?.getAttribute("data-card-id"))).toBe("case-2");
				return;
			}
			const search = page.getByRole("textbox", { name: "Search cards" });
			await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search cards");
			expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
			expect(await page.getByText("No cards", { exact: true }).isVisible()).toBe(true);
			return;
		}
		if (scenario === "switch-loading" || scenario === "switch-back") {
			await page.getByRole("button", { name: /Permit review/ }).click();
			await page.evaluate(() => {
				history.pushState(null, "", "?board=slow-board");
				dispatchEvent(new PopStateEvent("popstate"));
			});
			await requested.promise;
			await page.getByRole("status", { name: "Loading board" }).waitFor({ timeout: 5000 });
			expect(await page.locator(".gx-wb-panel,.gx-wb-columns").count()).toBe(0);
			if (scenario === "switch-back") {
				await page.evaluate(() => {
					history.pushState(null, "", "?board=filter-board");
					dispatchEvent(new PopStateEvent("popstate"));
				});
				await page.getByRole("button", { name: /Permit review/ }).waitFor({ timeout: 5000 });
				release.resolve();
				await page.waitForLoadState("networkidle");
				expect(await page.getByRole("button", { name: /Permit review/ }).isVisible()).toBe(true);
				expect(new URL(page.url()).searchParams.get("board")).toBe("filter-board");
				return;
			}
			release.resolve();
			await page.getByText("No cards", { exact: true }).waitFor({ timeout: 5000 });
			return;
		}
		if (scenario === "switch-failure") {
			await page.getByRole("button", { name: /Permit review/ }).click();
			await page.evaluate(() => {
				history.pushState(null, "", "?board=broken-board");
				dispatchEvent(new PopStateEvent("popstate"));
			});
			await page.getByText("Could not load board", { exact: true }).waitFor({ timeout: 5000 });
			expect(await page.locator(".gx-wb-panel,.gx-wb-columns").count()).toBe(0);
			await page.getByRole("button", { name: "Retry", exact: true }).click();
			await page.getByText("No cards", { exact: true }).waitFor({ timeout: 5000 });
			expect(new URL(page.url()).searchParams.get("board")).toBe("broken-board");
			return;
		}
		if (scenario === "clear-filter-focus") {
			const search = page.getByRole("textbox", { name: "Search cards" });
			await search.fill("no matching case");
			const clear = page.getByRole("button", { name: "Clear filters" });
			await clear.waitFor({ timeout: 5000 });
			await clear.focus();
			await page.keyboard.press("Enter");
			await page.getByRole("button", { name: /Permit review/ }).waitFor({ timeout: 5000 });
			expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
			return;
		}
		if (detailTab) {
			await page.getByRole("button", { name: /Permit review/ }).click();
			const tab = page.getByRole("tab", { name: detailTab });
			await tab.focus();
			await page.keyboard.press("Enter");
			const retry = page.getByRole("button", { name: "Retry", exact: true });
			await retry.waitFor({ timeout: 5000 });
			expect(await tab.evaluate((node) => node === document.activeElement)).toBe(true);
			await retry.press("Enter");
			if (focusAway) {
				await page.getByRole("status", { name: "Loading profile" }).waitFor({ timeout: 5000 });
				const search = page.getByRole("textbox", { name: "Search cards" });
				await search.focus();
				release.resolve();
				await retry.waitFor({ timeout: 5000 });
				expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
				return;
			}
			await retry.waitFor({ timeout: 5000 });
			expect(await retry.evaluate((node) => node === document.activeElement)).toBe(true);
			await page.keyboard.press("Enter");
			await page.getByText(detailTab === "Profile" ? "No properties" : "No linked objects", { exact: true }).waitFor({ timeout: 5000 });
			expect(reads).toBe(3);
			return;
		}
		if (scenario === "retry-focus") {
			const retry = page.getByRole("button", { name: "Retry", exact: true });
			await retry.waitFor({ timeout: 5000 });
			await retry.focus();
			await page.keyboard.press("Enter");
			await retry.waitFor({ timeout: 5000 });
			expect(await retry.evaluate((node) => node === document.activeElement)).toBe(true);
			await page.keyboard.press("Enter");
			await page.getByText("No cards", { exact: true }).waitFor({ timeout: 5000 });
			expect(reads).toBe(3);
			return;
		}
		if (scenario === "navigate" || scenario === "hash") {
			await requested.promise;
			await page.evaluate((hashOnly) => {
				history.pushState(null, "", hashOnly ? "#overview" : "?board=saved-case-board");
				dispatchEvent(new PopStateEvent("popstate"));
			}, scenario === "hash");
			if (scenario === "navigate") await page.getByText("No cards", { exact: true }).waitFor({ timeout: 5000 });
			release.resolve();
			await page.waitForLoadState("networkidle");
			if (scenario === "hash") {
				await page.getByRole("button", { name: /Permit contact/ }).waitFor({ timeout: 5000 });
				expect(writes).toHaveLength(1);
				return;
			}
			expect(writes).toEqual([]);
			expect(new URL(page.url()).searchParams.get("board")).toBe("saved-case-board");
			return;
		}
		const status = page.getByText(/^(Could not load board|No cards)$/);
		expect(await status.innerText({ timeout: 5000 })).toBe("Could not load board");
		expect(writes).toEqual([]);
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByRole("button", { name: /Permit contact/ }).waitFor({ timeout: 5000 });
		expect(writes).toHaveLength(1);
		expect(writes[0]).toMatchObject({ cards: [{ pk: "contact-1", title: "Permit contact" }] });
	} finally {
		release.resolve();
		await browser?.close();
		await server.stop(true);
	}
});
