import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;

test("actual linked-filter loading and failure retain compact selected details", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-detail-mounted.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const script = await build.outputs.find((item) => item.path.endsWith(".js"))?.text();
	const emittedCss = await build.outputs.find((item) => item.path.endsWith(".css"))?.text() ?? "";
	const styles = `${await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()}${await Bun.file(`${root}/web/gotham/gotham.css`).text()}${emittedCss}`;
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const card = { id: "case-1", title: "Community permit review", type: "case", pk: "one", stage: "intake", priority: 1, created: "2026-11-30T12:00:00Z", checks: [false, false, false, false], log: [] };
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(styles, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/boards/missing-board") return Response.json({}, { status: 503 });
		if (path === "/gotham/api/v1/boards") return Response.json({ data: [{ id: "case-board", name: "Community cases", cards: [card] }] });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
		if (path.endsWith("/outgoingLinkTypes")) {
			requested.resolve();
			await release.promise;
			return Response.json({}, { status: 503 });
		}
		if (path === "/gotham/api/users") return Response.json({ data: Array.from({ length: 12 }, (_, index) => ({ id: `reviewer-${index}`, username: `reviewer${index}`, displayName: `Civilian Municipal Permit Reviewer ${index}`, initials: "CR" })) });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1504, height: 840 } });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench`);
		await page.setViewportSize({ width: 320, height: 100 });
		await page.getByRole("button", { name: "Collapse Intake" }).click();
		const expand = page.getByRole("button", { name: "Expand Intake" });
		const expandBounds = await expand.boundingBox();
		if (!expandBounds) throw new Error("Folded stage must remain visible");
		expect(expandBounds.y).toBeGreaterThanOrEqual(0);
		expect(expandBounds.y + expandBounds.height).toBeLessThanOrEqual(100);
		expect(await expand.locator(".gx-wb-folded-title").evaluate((element) => getComputedStyle(element).display)).toBe("none");
		expect(await expand.locator(".gx-wb-tag").evaluate((element) => getComputedStyle(element).display)).toBe("none");
		await expand.click();
		await page.setViewportSize({ width: 1504, height: 840 });
		const selected = page.locator(".gx-wb-card").first();
		await selected.click();
		await page.setViewportSize({ width: 240, height: 180 });
		await page.getByRole("combobox", { name: "Assigned to" }).click();
		const assigneeMenu = page.locator(".gx-wb-assignee-results .bp6-menu");
		await assigneeMenu.getByRole("option").last().waitFor();
		await page.waitForFunction(() => {
			const popover = document.querySelector(".gx-wb-assignee-results");
			return popover && !popover.getAnimations({ subtree: true }).some((animation) => animation.playState === "running");
		});
		const assigneeBounds = await assigneeMenu.boundingBox();
		if (!assigneeBounds) throw new Error("Assignee results must be visible");
		expect(assigneeBounds.y).toBeGreaterThanOrEqual(0);
		expect(assigneeBounds.y + assigneeBounds.height).toBeLessThanOrEqual(180);
		await assigneeMenu.getByRole("option").last().scrollIntoViewIfNeeded();
		const finalPersonBounds = await assigneeMenu.getByRole("option").last().boundingBox();
		if (!finalPersonBounds) throw new Error("Final assignee must be reachable");
		expect(finalPersonBounds.y + finalPersonBounds.height).toBeLessThanOrEqual(180);
		await page.getByRole("combobox", { name: "Assigned to" }).press("Escape");
		await assigneeMenu.waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 200, height: 160 });
		await page.getByRole("button", { name: "Move card", exact: true }).click();
		const moveMenu = page.locator(".gx-wb-portal .bp6-popover > .bp6-popover-content > .bp6-menu");
		await moveMenu.waitFor();
		const lastStage = moveMenu.getByRole("menuitem", { name: "Move to Done" });
		const menuBounds = await moveMenu.boundingBox();
		if (!menuBounds) throw new Error("Move menu must be visible");
		expect(menuBounds.y + menuBounds.height).toBeLessThanOrEqual(160);
		await page.setViewportSize({ width: 160, height: 160 });
		const narrowMenuBounds = await moveMenu.boundingBox();
		if (!narrowMenuBounds) throw new Error("Move menu must stay visible after resize");
		expect(narrowMenuBounds.x).toBeGreaterThanOrEqual(0);
		expect(narrowMenuBounds.x + narrowMenuBounds.width).toBeLessThanOrEqual(160);
		await lastStage.scrollIntoViewIfNeeded();
		const lastBounds = await lastStage.boundingBox();
		if (!lastBounds) throw new Error("Last stage must stay reachable");
		expect(lastBounds.y + lastBounds.height).toBeLessThanOrEqual(160);
		await lastStage.press("Escape");
		await moveMenu.waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 320, height: 200 });
		await selected.click({ button: "right" });
		const cardMenu = await page.locator(".gx-wb-cardmenu").boundingBox();
		if (!cardMenu) throw new Error("Card context menu must open");
		expect(cardMenu.x).toBeGreaterThanOrEqual(0);
		expect(cardMenu.y).toBeGreaterThanOrEqual(0);
		expect(cardMenu.x + cardMenu.width).toBeLessThanOrEqual(320);
		expect(cardMenu.y + cardMenu.height).toBeLessThanOrEqual(200);
		const archive = page.getByRole("menuitem", { name: "Archive card", exact: true });
		await archive.scrollIntoViewIfNeeded();
		const archiveBounds = await archive.boundingBox();
		expect(archiveBounds?.y).toBeGreaterThanOrEqual(0);
		expect(archiveBounds && archiveBounds.y + archiveBounds.height).toBeLessThanOrEqual(200);
		await page.getByRole("menuitem", { name: "Filter to linked objects", exact: true }).scrollIntoViewIfNeeded();
		await page.getByRole("menuitem", { name: "Filter to linked objects", exact: true }).click();
		await requested.promise;
		await page.getByRole("status", { name: "Loading linked objects" }).waitFor();
		for (const state of ["loading", "error"]) {
			if (state === "error") {
				release.resolve();
				await page.getByText("Could not load linked objects", { exact: true }).waitFor();
			}
			for (const width of [1504, 480, 320]) {
				await page.setViewportSize({ width, height: 640 });
				const panel = await page.getByRole("complementary", { name: "Card details" }).boundingBox();
				const close = await page.getByRole("button", { name: "Close details" }).boundingBox();
				if (!panel || !close) throw new Error("Selected pane and Close must remain mounted");
				expect(panel.x + panel.width).toBe(width);
				expect(close.x).toBeGreaterThanOrEqual(0);
				expect(close.x + close.width).toBeLessThanOrEqual(width);
			}
		}
		await page.getByRole("button", { name: "Close details" }).click();
		expect(await page.getByRole("complementary", { name: "Card details" }).count()).toBe(0);
		expect(await page.getByRole("button", { name: "Retry", exact: true }).isVisible()).toBe(true);
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=missing-board`);
		await page.getByText("Could not load board", { exact: true }).waitFor();
		for (const height of [120, 100]) {
			await page.setViewportSize({ width: 320, height });
			const state = page.locator(".gx-wb > .bp6-non-ideal-state");
			await state.evaluate((element) => { element.scrollTop = element.scrollHeight; });
			const retry = await page.getByRole("button", { name: "Retry", exact: true }).boundingBox();
			expect(retry?.y).toBeGreaterThanOrEqual(0);
			expect(retry && retry.y + retry.height).toBeLessThanOrEqual(height + 1);
		}
	} finally {
		release.resolve();
		await browser.close();
		await server.stop(true);
	}
});
