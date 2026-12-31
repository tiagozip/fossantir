import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("right-clicking a slide duplicates, moves and deletes it", async () => {
	const build = await Bun.build({
		entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`],
		target: "browser",
		define: { "process.env.NODE_ENV": '"production"' },
	});
	expect(build.success).toBe(true);
	const js = await build.outputs
		.find((entry) => entry.path.endsWith(".js"))
		?.text();
	const deck = {
		id: "deck-a",
		title: "Harbor briefing",
		slides: [
			{ id: "s1", kind: "text", title: "Overview", body: "First" },
			{
				id: "s2",
				kind: "text",
				title: "Analysis",
				body: "Second",
				template: {
					related: {
						maps: [{ rid: "map-harbor", type: "gaia-map", name: "Harbor map" }],
					},
				},
			},
			{ id: "s3", kind: "text", title: "Closing", body: "Third" },
		] as Record<string, unknown>[],
		updatedAt: "2026-01-01T00:00:00Z",
	};
	const root = `${import.meta.dir}/../..`;
	const css = (
		await Promise.all(
			[
				"node_modules/@blueprintjs/core/lib/css/blueprint.css",
				"web/gotham/gotham.css",
				"web/gotham/slides.css",
			].map((file) => Bun.file(`${root}/${file}`).text()),
		)
	).join("\n");
	const server = Bun.serve({
		port: 0,
		fetch: async (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js")
				return new Response(js, {
					headers: { "content-type": "application/javascript" },
				});
			if (path === "/app.css")
				return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/decks")
				return Response.json({ data: [deck] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes")
				return Response.json({ data: [] });
			if (path === "/compass/api/search") return Response.json([]);
			if (path === "/gotham/api/v1/decks/deck-a") {
				if (req.method === "PUT") Object.assign(deck, await req.json());
				return Response.json(deck);
			}
			return new Response(
				'<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>',
				{ headers: { "content-type": "text/html" } },
			);
		},
	});
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({
			viewport: { width: 1280, height: 800 },
		});
		await page.goto(
			`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`,
		);
		await page.locator("#gx-sl-f-title").waitFor();
		const saved = () =>
			page.waitForFunction(() =>
				document
					.querySelector(".gx-sl-status")
					?.textContent?.startsWith("Saved at"),
			);

		await page
			.locator(".gx-sl-section", { hasText: "Analysis" })
			.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Duplicate slide" }).click();
		await saved();
		expect(deck.slides.map((s) => s.title)).toEqual([
			"Overview",
			"Analysis",
			"Analysis",
			"Closing",
		]);
		expect(deck.slides[2].id).not.toBe(deck.slides[1].id);
		expect(deck.slides[2].template).toEqual(deck.slides[1].template);
		expect(
			await page.locator(".gx-sl-section.gx-active").textContent(),
		).toContain("Analysis");
		expect(await page.locator("#gx-sl-f-body").inputValue()).toBe("Second");

		await page.locator(".gx-sl-section").nth(3).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move up" }).click();
		await saved();
		expect(deck.slides.map((s) => s.title)).toEqual([
			"Overview",
			"Analysis",
			"Closing",
			"Analysis",
		]);
		expect(
			await page.locator(".gx-sl-section.gx-active").textContent(),
		).toContain("Closing");

		await page.locator(".gx-sl-section").first().click({ button: "right" });
		const menuItem = page.getByRole("menuitem", { name: "Duplicate slide" });
		expect(
			await page.getByRole("menuitem", { name: "Move up" }).isDisabled(),
		).toBe(true);
		await menuItem.focus();
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Move down" }).evaluate((item) => item === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		expect(await page.getByRole("menuitem", { name: "Delete slide" }).evaluate((item) => item === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await menuItem.evaluate((item) => item === document.activeElement)).toBe(true);
		await page.locator(".gx-sl-section").first().focus();
		await page.keyboard.press("Escape");
		await menuItem.waitFor({ state: "hidden", timeout: 2000 });
		const overviewButton = page.locator(".gx-sl-section").first();
		await overviewButton.click({ button: "right" });
		await menuItem.focus();
		await page.keyboard.press("Escape");
		await menuItem.waitFor({ state: "hidden", timeout: 2000 });
		expect(
			await overviewButton.evaluate(
				(button) => document.activeElement === button,
			),
		).toBe(true);

		await page.locator(".gx-sl-section").nth(3).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete slide" }).focus();
		await page.keyboard.press("Enter");
		await saved();
		expect(await page.locator(".gx-sl-section.gx-active").evaluate((row) => document.activeElement === row)).toBe(true);

		await page.locator(".gx-sl-section").first().click({ button: "right" });
		await menuItem.focus();
		const duplicateSave = page.waitForResponse((response) => response.request().method() === "PUT" && response.request().postDataJSON()?.slides?.length === 4);
		await page.evaluate(() => {
			(document.querySelector('[role="menuitem"]') as HTMLElement).click();
			(document.querySelector('#gx-sl-f-title') as HTMLElement).focus();
		});
		await duplicateSave;
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.locator("#gx-sl-f-title").evaluate((field) => document.activeElement === field)).toBe(true);
		await page.locator(".gx-sl-section", { hasText: "Overview" }).nth(1).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete slide" }).click();
		await saved();
		expect(deck.slides.map((s) => s.title)).toEqual(["Overview", "Analysis", "Closing"]);

		await page.getByRole("button", { name: "Thumbnails" }).click();
		await page.locator(".gx-sl-thumb").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move down" }).click();
		await saved();
		expect(deck.slides.map((s) => s.title)).toEqual([
			"Analysis",
			"Overview",
			"Closing",
		]);

		await page.locator(".gx-sl-frame").nth(2).click({ button: "right" });
		await menuItem.focus();
		await page.keyboard.press("Escape");
		await menuItem.waitFor({ state: "hidden", timeout: 2000 });
		expect(
			await page
				.locator(".gx-sl-stage")
				.evaluate((stage) => document.activeElement === stage),
		).toBe(true);
		await page.locator(".gx-sl-frame").nth(2).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Duplicate slide" }).click();
		await saved();
		expect(deck.slides.map((s) => s.title)).toEqual([
			"Analysis",
			"Overview",
			"Closing",
			"Closing",
		]);
		const lookup = Promise.withResolvers<void>();
		await page.route("**/objects/Airport/APT-1", async (route) => {
			await lookup.promise;
			await route.fulfill({
				json: { __apiName: "Airport", __primaryKey: "APT-1", name: "Airport" },
			});
		});
		await page.locator(".gx-sl-section").first().click();
		await page.locator(".gx-sl-canvas").evaluate((canvas) => {
			const data = new DataTransfer();
			data.setData(
				"text/uri-list",
				`${location.origin}/workspace/dossier?object=Airport/APT-1`,
			);
			canvas.dispatchEvent(
				new DragEvent("drop", {
					bubbles: true,
					cancelable: true,
					dataTransfer: data,
				}),
			);
		});
		const overview = deck.slides[1].id;
		await page
			.locator(".gx-sl-section", { hasText: "Overview" })
			.click({ button: "right" });
		const nextSave = () =>
			page.waitForResponse(
				(response) =>
					response.request().method() === "PUT" &&
					response.url().endsWith("/decks/deck-a"),
			);
		const insertion = nextSave();
		lookup.resolve();
		await insertion;
		const before = deck.slides.map((s) => s.id);
		expect(before.indexOf(overview)).toBe(2);
		const duplicate = nextSave();
		await page.getByRole("menuitem", { name: "Duplicate slide" }).click();
		await duplicate;
		expect(
			deck.slides.map((s) => s.id).filter((id) => before.includes(id)),
		).toEqual(before);
		expect(deck.slides.slice(2, 4).map((s) => s.title)).toEqual([
			"Overview",
			"Overview",
		]);
		await page.reload();
		await page.locator("#gx-sl-f-title").waitFor();
		expect(await page.locator(".gx-sl-section").count()).toBe(6);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
