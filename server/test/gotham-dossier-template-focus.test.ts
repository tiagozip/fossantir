import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([1165, 320])("template chooser recovers search and focus with production styles at %d px", async (width) => {
	const result = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!result.success) throw new Error(result.logs.map(String).join("\n"));
	const script = await result.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	let creations = 0;
	const failedCreation = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers" && request.method === "POST") {
				creations++;
				if (creations === 1) await failedCreation.promise;
				if (creations <= 2) return Response.json({}, { status: 503 });
				return Response.json({ id: "created", title: "Created" });
			}
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: [{ id: "template", title: "Operations template", template: true, updatedAt: "2024-01-01", createdBy: "u" }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		await page.goto(`http://localhost:${server.port}/workspace/dossier`);
		const trigger = page.getByRole("button", { name: "More ways to create" });
		await trigger.click();
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		const dialog = page.getByRole("dialog", { name: "Choose a template" });
		await dialog.getByRole("button", { name: /Operations template/ }).waitFor();
		await dialog.getByRole("textbox", { name: "Search templates" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search templates");
		expect(await dialog.getByRole("textbox", { name: "Search templates" }).evaluate((element) => element === document.activeElement)).toBe(true);
		const search = dialog.getByRole("textbox", { name: "Search templates" });
		await search.fill("No matching template");
		await search.evaluate((element) => {
			element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
		});
		await page.waitForTimeout(350);
		expect(await dialog.isVisible()).toBe(true);
		await dialog.getByRole("heading", { name: "No matching templates", exact: true }).waitFor({ timeout: 2000 });
		await dialog.getByRole("button", { name: "Clear search" }).press("Enter");
		await dialog.getByRole("button", { name: /Operations template/ }).waitFor();
		expect(await search.inputValue()).toBe("");
		expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
		await dialog.getByRole("button", { name: /Operations template/ }).evaluate((element) => {
			element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			(element as HTMLElement).click();
		});
		await dialog.waitFor({ state: "hidden" });
		expect(creations).toBe(0);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More ways to create");
		expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
		for (const key of ["Tab", "Shift+Tab"]) {
			await trigger.click();
			await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
			await dialog.getByRole("textbox", { name: "Search templates" }).focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			await dialog.waitFor({ state: "hidden" });
			const focused = await page.evaluate(() => ({ label: document.activeElement?.getAttribute("aria-label"), text: document.activeElement?.textContent?.trim() }));
			if (key === "Tab") expect(focused.label).toBe("Filter dossiers by title");
			else expect(focused.label).not.toBe("More ways to create");
		}
		await trigger.click();
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		await dialog.getByRole("button", { name: /Operations template/ }).waitFor();
		await dialog.getByRole("button", { name: "Cancel", exact: true }).evaluate((element) => {
			const template = element.closest(".gx-ds-templates")?.querySelector<HTMLButtonElement>(".bp6-dialog-body button");
			(element as HTMLElement).click();
			template?.click();
		});
		await dialog.waitFor({ state: "hidden" });
		expect(creations).toBe(0);
		await trigger.click();
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		await search.fill("Operations");
		const choice = dialog.getByRole("button", { name: /Operations template/ });
		await choice.press("Enter");
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>(".gx-ds-templates .bp6-dialog-body button")?.disabled);
		expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await trigger.click();
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		await dialog.waitFor();
		failedCreation.resolve();
		await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".gx-ds-templates .bp6-dialog-body button")?.disabled);
		expect(await dialog.getByRole("alert").count()).toBe(0);
		await choice.press("Enter");
		await dialog.getByRole("alert").getByText("Could not create dossier. Try again.").waitFor();
		expect(await search.inputValue()).toBe("Operations");
		expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await choice.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForURL("**/workspace/dossier?dossier=created");
		expect(creations).toBe(3);
	} finally {
		failedCreation.resolve();
		await browser?.close();
		await server.stop(true);
	}
});
