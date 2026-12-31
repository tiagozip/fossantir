import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([{ retryFrom: "home", width: 1165 }, { retryFrom: "template", width: 320 }])("distinguishes dossier list states and preserves retry focus: %j", async ({ retryFrom, width }) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const origin = `http://localhost:${server.port}`;
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	const gate = Promise.withResolvers<void>();
	const retryGate = Promise.withResolvers<void>();
	const deleteGate = Promise.withResolvers<void>();
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		const endpoint = "**/gotham/api/v1/dossiers";
		await page.route(endpoint, async (route) => {
			await gate.promise;
			await route.fulfill({ json: { data: [{ id: "test-report", title: "Sample report", updatedAt: "2026-01-01T12:00:00Z" }] } });
		});
		await page.goto(`${origin}/workspace/dossier`);
		await page.getByRole("status", { name: "Loading dossiers" }).waitFor();
		expect(await page.locator(".gx-dossier-home .gx-oe-count").count()).toBe(0);
		await page.getByRole("button", { name: "More ways to create" }).click();
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		const templateDialog = page.getByRole("dialog", { name: "Choose a template" });
		await templateDialog.getByRole("status", { name: "Loading templates" }).waitFor();
		expect(await templateDialog.getByText("No templates found", { exact: true }).count()).toBe(0);
		gate.resolve();
		await templateDialog.getByText("No templates found", { exact: true }).waitFor();
		await templateDialog.getByRole("button", { name: "Cancel" }).click();
		const row = page.getByRole("button", { name: /^Sample report/ });
		await row.waitFor();
		const filter = page.getByRole("textbox", { name: "Filter dossiers by title" });
		await filter.fill("unmatched");
		await page.getByText("No matching dossiers", { exact: true }).waitFor();
		expect(await row.count()).toBe(0);
		await page.getByRole("button", { name: "Clear filter" }).click();
		await row.waitFor();
		expect(await filter.inputValue()).toBe("");

		await page.unroute(endpoint);
		await page.route(endpoint, (route) => route.fulfill({ json: { data: [] } }));
		await page.reload();
		await page.getByText("No dossiers yet", { exact: true }).waitFor();

		await page.unroute(endpoint);
		await page.route(endpoint, (route) => route.fulfill({ status: 500 }));
		await page.reload();
		await page.getByText("Could not load dossiers.").waitFor();
		expect(await page.getByText("No dossiers yet", { exact: true }).count()).toBe(0);
		await page.getByRole("button", { name: "More ways to create" }).click();
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		await page.getByRole("dialog", { name: "Choose a template" }).getByRole("alert").filter({ hasText: "Could not load templates." }).waitFor();
		if (retryFrom === "home") {
			await templateDialog.getByRole("button", { name: "Cancel" }).click();
			await templateDialog.waitFor({ state: "hidden" });
		}
		await page.unroute(endpoint);
		let retries = 0;
		await page.route(endpoint, async (route) => {
			retries++;
			await retryGate.promise;
			await route.fulfill({ json: { data: [{ id: "recovered", title: "Recovered report", updatedAt: "2026-01-01T12:00:00Z" }] } });
		});
		if (retryFrom === "home") {
			await page.getByRole("button", { name: "Retry" }).press("Enter");
			await page.getByRole("status", { name: "Loading dossiers" }).waitFor();
			expect(await filter.evaluate((el) => el === document.activeElement)).toBe(true);
			await page.getByRole("button", { name: "More ways to create" }).click();
			await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		} else {
			await templateDialog.getByRole("button", { name: "Retry" }).press("Enter");
			await templateDialog.getByRole("status", { name: "Loading templates" }).waitFor();
			expect(await templateDialog.getByRole("textbox", { name: "Search templates" }).evaluate((el) => el === document.activeElement)).toBe(true);
		}
		await page.getByRole("dialog", { name: "Choose a template" }).getByRole("status", { name: "Loading templates" }).waitFor();
		retryGate.resolve();
		await templateDialog.getByText("No templates found", { exact: true }).waitFor();
		await templateDialog.getByRole("button", { name: "Cancel" }).click();
		await page.getByRole("button", { name: /^Recovered report/ }).waitFor();
		expect(retries).toBe(1);
		expect(await page.getByText("Could not load dossiers.").count()).toBe(0);

		await page.unroute(endpoint);
		await page.route(endpoint, (route) => route.fulfill({ json: { data: [{ id: "trash-me", title: "Trash me", updatedAt: "2026-01-01T12:00:00Z" }] } }));
		await page.route("**/gotham/api/v1/dossiers/trash-me", (route) => route.fulfill({ status: 500 }));
		await page.reload();
		const trashRow = page.getByRole("button", { name: /^Trash me/ });
		await trashRow.waitFor();
		const trash = page.getByRole("button", { name: "Move Trash me to the trash" });
		await trash.click();
		await page.getByRole("alert").filter({ hasText: "Could not move Trash me to the trash. Try again." }).waitFor();
		expect(await trashRow.count()).toBe(1);
		await page.unroute("**/gotham/api/v1/dossiers/trash-me");
		let deletes = 0;
		await page.route("**/gotham/api/v1/dossiers/trash-me", async (route) => {
			deletes++;
			await deleteGate.promise;
			await route.fulfill({ status: 204 });
		});
		await trash.click();
		await page.waitForFunction(() => document.querySelector(".gx-ds-home-row .bp6-button.bp6-loading") !== null);
		expect(await trash.isDisabled()).toBe(true);
		expect(await page.getByRole("alert").count()).toBe(0);
		deleteGate.resolve();
		await trashRow.waitFor({ state: "detached" });
		await page.getByText("No dossiers yet", { exact: true }).waitFor();
		expect(deletes).toBe(1);
	} finally {
		gate.resolve();
		retryGate.resolve();
		deleteGate.resolve();
		await browser?.close();
		await server.stop(true);
	}
});
