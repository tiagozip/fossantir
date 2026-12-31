import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["ready", "pending", "context-menu", "add-card", "reused-card-id", "clear-reapply", "autosave", "repeat-new", "leave-pending-new", "return-pending-new", "failed-add-return", "failed-menu-return", "failed-card-return", "card-switch", "card-fragment", "card-default-fragment", "card-menu-switch"])("board interactions discard stale state: %s", async (scenario) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const card = (id: string, title: string) => ({ id, title, type: "case", pk: id, stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] });
	let sourceRequests = 0;
	let created = 0;
	const savedBoards = new Map<string, { cards: { starred?: boolean }[] }>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 30,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(blueprint + css, { headers: { "content-type": "text/css" } });
			if (request.method === "POST" && path === "/gotham/api/v1/boards") {
				const id = `new-${++created}`;
				requested.resolve();
				await release.promise;
				return Response.json({ id, name: "Untitled board", cards: [] });
			}
			if (request.method === "PUT" && path.startsWith("/gotham/api/v1/boards/")) {
				const board = await request.json() as { cards: { starred?: boolean }[] };
				savedBoards.set(path.split("/").at(-1) ?? "", board);
				return Response.json(board);
			}
			if (path === "/gotham/api/v1/boards") return Response.json({ data: [{ id: "one", name: "First board", cards: [card("source", "Source case"), card("linked", "Linked case")] }] });
			if (path === "/gotham/api/v1/boards/one") return Response.json({ id: "one", name: "First board", cards: [card("source", "Source case"), card("linked", "Linked case")] });
			if (path === "/gotham/api/v1/boards/two") return scenario.startsWith("failed-") ? new Response("unavailable", { status: 503 }) : Response.json({ id: "two", name: "Second board", cards: [card("other", "Other case"), ...(scenario === "reused-card-id" ? [{ ...card("source", "New source case"), pk: "new-source" }] : [])] });
			if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "related", displayName: "Related cases" }] });
			if (path.endsWith("/objects/case/source/links/related")) {
				const attempt = ++sourceRequests;
				requested.resolve();
				if (scenario === "pending" || scenario === "reused-card-id" || (scenario === "clear-reapply" && attempt === 1)) await release.promise;
				return Response.json({ data: scenario === "clear-reapply" && attempt === 1 ? [] : [{ __apiName: "case", __primaryKey: "linked" }] });
			}
			if (path.endsWith("/objects/case/new-source/links/related")) return Response.json({ data: [{ __apiName: "case", __primaryKey: "other" }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		if (scenario === "clear-reapply") await page.route("**/objects/case/source/links/related?*", (route) => route.continue({ url: `${route.request().url()}&attempt=${crypto.randomUUID()}` }));
		await page.goto(scenario === "card-default-fragment" ? `http://localhost:${server.port}/workspace/targetWorkbench#start` : `http://localhost:${server.port}/workspace/targetWorkbench?board=one${scenario === "failed-card-return" ? "&card=source" : ""}`);
		if (scenario === "card-default-fragment") {
			await page.waitForURL((url) => url.searchParams.get("board") === "one");
			await page.getByRole("button", { name: /Source case/ }).click();
			await page.evaluate(() => history.pushState({ fragment: true }, "", "#overview"));
			await page.goBack();
			await page.waitForURL((url) => url.hash === "#start");
			await page.waitForTimeout(100);
			expect(await page.locator(".gx-wb-panel-bar").getByText("Source case").count()).toBe(1);
			return;
		}
		if (scenario === "failed-card-return") {
			await page.locator(".gx-wb-panel-bar").getByText("Source case").waitFor();
			await page.evaluate(() => { history.pushState(null, "", "?board=two"); dispatchEvent(new PopStateEvent("popstate")); });
			await page.getByText("Could not load board", { exact: true }).waitFor();
			await page.goBack();
			await page.getByRole("button", { name: /Source case/ }).waitFor();
			expect(await page.locator(".gx-wb-panel-bar").innerText()).toContain("Source case");
			return;
		}
		if (scenario === "card-menu-switch") {
			await page.getByRole("button", { name: /Source case/ }).click({ button: "right" });
			await page.getByRole("menuitem", { name: "Archive card" }).waitFor();
			await page.evaluate(() => { history.pushState(null, "", "?board=one&card=linked"); dispatchEvent(new PopStateEvent("popstate")); });
			await page.locator(".gx-wb-panel-bar").getByText("Linked case").waitFor();
			expect(await page.getByRole("menuitem", { name: "Archive card" }).count()).toBe(0);
			return;
		}
		if (scenario === "card-fragment") {
			await page.getByRole("button", { name: /Source case/ }).click();
			await page.evaluate(async () => {
				const changed = new Promise<void>((resolve) => addEventListener("popstate", () => resolve(), { once: true }));
				location.hash = "overview";
				await changed;
				await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
			});
			expect(await page.locator(".gx-wb-panel-bar").getByText("Source case").count()).toBe(1);
			return;
		}
		if (scenario === "card-switch") {
			await page.getByRole("button", { name: /Source case/ }).waitFor();
			await page.evaluate(() => { history.pushState(null, "", "?board=two&card=other"); dispatchEvent(new PopStateEvent("popstate")); });
			await page.getByRole("button", { name: /Other case/ }).waitFor();
			expect(await page.locator(".gx-wb-panel-bar").innerText()).toContain("Other case");
			for (const query of ["&card=missing", ""]) {
				await page.evaluate((suffix) => { history.pushState(null, "", `?board=two${suffix}`); dispatchEvent(new PopStateEvent("popstate")); }, query);
				await page.waitForFunction(() => !document.querySelector(".gx-wb-panel-bar"), undefined, { timeout: 5000 });
				expect(await page.getByRole("button", { name: /Other case/ }).count()).toBe(1);
				await page.goBack();
				await page.locator(".gx-wb-panel-bar").getByText("Other case").waitFor({ timeout: 5000 });
			}
			return;
		}
		if (scenario === "failed-add-return" || scenario === "failed-menu-return") {
			if (scenario === "failed-add-return") {
				await page.getByRole("button", { name: "Add card", exact: true }).click();
				await page.getByRole("combobox", { name: "Search objects to add" }).fill("Permit");
			} else {
				await page.getByRole("button", { name: /Source case/ }).click({ button: "right" });
				await page.getByRole("menuitem", { name: "Archive card" }).waitFor();
			}
			await page.evaluate(() => { history.pushState(null, "", "?board=two"); dispatchEvent(new PopStateEvent("popstate")); });
			await page.getByText("Could not load board", { exact: true }).waitFor();
			await page.goBack();
			await page.getByRole("button", { name: /Source case/ }).waitFor();
			expect(await page.getByRole("combobox", { name: "Search objects to add" }).count()).toBe(0);
			expect(await page.getByRole("menuitem", { name: "Archive card" }).count()).toBe(0);
			return;
		}
		if (scenario === "repeat-new" || scenario === "leave-pending-new" || scenario === "return-pending-new") {
			await page.getByRole("button", { name: /Source case/ }).waitFor();
			const create = () => page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
			await create();
			await requested.promise;
			if (scenario === "leave-pending-new" || scenario === "return-pending-new") {
				await page.evaluate(() => {
					history.pushState(null, "", "?board=two");
					dispatchEvent(new PopStateEvent("popstate"));
				});
				await page.getByRole("button", { name: /Other case/ }).click();
				if (scenario === "return-pending-new") {
					await page.evaluate(() => {
						history.pushState(null, "", "?board=one");
						dispatchEvent(new PopStateEvent("popstate"));
					});
					await page.getByRole("button", { name: /Source case/ }).click();
				}
				release.resolve();
				await page.waitForLoadState("networkidle");
				expect(new URL(page.url()).searchParams.get("board")).toBe(scenario === "return-pending-new" ? "one" : "two");
				expect(await page.locator(".gx-wb-panel-bar").innerText()).toContain(scenario === "return-pending-new" ? "Source case" : "Other case");
				return;
			}
			await create();
			release.resolve();
			await page.getByText("No cards", { exact: true }).waitFor();
			await page.waitForLoadState("networkidle");
			expect(created).toBe(1);
			await create();
			await page.waitForURL((url) => url.searchParams.get("board") === "new-2", { timeout: 5000 });
			expect(created).toBe(2);
			return;
		}
		if (scenario === "autosave") {
			await page.getByRole("button", { name: /Source case/ }).click();
			const star = page.getByRole("button", { name: "Star card", exact: true });
			await star.waitFor();
			await page.clock.install();
			await page.clock.pauseAt(new Date(Date.now() + 100));
			await page.evaluate(() => {
				document.querySelector<HTMLButtonElement>('button[aria-label="Star card"]')?.click();
				history.pushState(null, "", "?board=two");
				dispatchEvent(new PopStateEvent("popstate"));
			});
			await page.locator('[data-card-id="other"]').dispatchEvent("click");
			await star.dispatchEvent("click");
			await page.clock.runFor(500);
			for (let attempt = 0; attempt < 100 && !(savedBoards.get("two")?.cards[0]?.starred && savedBoards.get("one")?.cards[0]?.starred); attempt++) await Bun.sleep(100);
			expect(savedBoards.get("two")?.cards[0]?.starred).toBe(true);
			expect(savedBoards.get("one")?.cards[0]?.starred).toBe(true);
			return;
		}
		if (scenario === "add-card") await page.getByRole("button", { name: "Add card", exact: true }).click();
		else await page.getByRole("button", { name: /Source case/ }).click({ button: "right" });
		if (scenario !== "context-menu" && scenario !== "add-card") {
			await page.getByRole("menuitem", { name: "Filter to linked objects" }).click();
			await requested.promise;
			if (scenario === "ready") await page.getByRole("button", { name: /Linked case/ }).waitFor();
		}
		if (scenario === "clear-reapply") {
			await page.getByRole("button", { name: "Clear linked filter" }).press("Space");
			await page.locator(".gx-wb-cardmenu").waitFor({ state: "hidden" });
			await page.getByRole("button", { name: /Source case/ }).click({ button: "right" });
			await page.getByRole("menuitem", { name: "Filter to linked objects" }).click();
			await page.getByRole("button", { name: /Linked case/ }).waitFor();
			release.resolve();
			await page.waitForLoadState("networkidle");
			expect(await page.getByRole("button", { name: /Linked case/ }).isVisible()).toBe(true);
			expect(await page.getByText("No linked cards", { exact: true }).count()).toBe(0);
			return;
		}
		await page.evaluate(() => {
			history.pushState(null, "", "?board=two");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("button", { name: /Other case/ }).waitFor({ timeout: 5000 });
		if (scenario === "reused-card-id") {
			await page.getByRole("button", { name: /New source case/ }).click({ button: "right" });
			await page.getByRole("menuitem", { name: "Filter to linked objects" }).click();
			await page.getByText("Linked to New source case", { exact: true }).waitFor();
			await page.getByRole("button", { name: /Other case/ }).waitFor();
			release.resolve();
			await page.waitForLoadState("networkidle");
			expect(await page.getByRole("button", { name: /Other case/ }).isVisible()).toBe(true);
			expect(await page.getByText("Linked to New source case", { exact: true }).isVisible()).toBe(true);
			return;
		}
		release.resolve();
		await page.waitForLoadState("networkidle");
		expect(await page.getByRole("button", { name: /Other case/ }).isVisible()).toBe(true);
		expect(await page.getByRole("button", { name: "Clear linked filter" }).count()).toBe(0);
		expect(await page.locator(".gx-wb-panel").count()).toBe(0);
		expect(await page.getByRole("menuitem", { name: "Archive card", exact: true }).count()).toBe(0);
		expect(await page.getByRole("combobox", { name: "Search objects to add", exact: true }).count()).toBe(0);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
