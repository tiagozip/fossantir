import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("template chooser labels fit their buttons without losing full text", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const title = `LongTemplate_${"UnbrokenTitle".repeat(30)}End`;
	const author = `Reviewer ${"Long display name ".repeat(20)}End`;
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: [{ id: "template", title, template: true, createdBy: "reviewer", updatedAt: "2026-11-01T00:00:00Z", content: [] }] });
			if (path === "/gotham/api/users/resolve") return Response.json({ data: { reviewer: { id: "reviewer", displayName: author, username: "reviewer", active: true } } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const width of [1165, 320]) {
			await page.setViewportSize({ width, height: 701 });
			await page.goto(`${server.url}workspace/dossier`);
			await page.getByRole("button", { name: "More ways to create" }).click();
			await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
			const dialog = page.getByRole("dialog", { name: "Choose a template" });
			const button = dialog.getByRole("button", { name: `${title} · ${author}`, exact: true });
			await button.waitFor();
			const details = await button.evaluate((element) => {
				const label = element.querySelector<HTMLElement>(".bp6-button-text")!;
				const bounds = element.getBoundingClientRect();
				const text = label.getBoundingClientRect();
				const range = document.createRange();
				range.selectNodeContents(label);
				return { client: element.clientWidth, scroll: element.scrollWidth, right: bounds.right, labelRight: text.right, content: label.textContent, whitespace: getComputedStyle(label).whiteSpace, labelScroll: label.scrollWidth, labelWidth: label.clientWidth, lines: new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size };
			});
			expect(details.scroll).toBe(details.client);
			expect(details.labelRight).toBeLessThanOrEqual(details.right);
			expect(details.content).toBe(`${title} · ${author}`);
			expect(details.whitespace).toBe("normal");
			expect(details.labelScroll).toBeLessThanOrEqual(details.labelWidth);
			expect(details.lines).toBeGreaterThan(1);
			await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		}
		await page.setViewportSize({ width: 1165, height: 701 });
		await page.emulateMedia({ forcedColors: "active" });
		await page.goto(`${server.url}workspace/dossier`);
		await page.getByRole("button", { name: "More ways to create" }).click();
		const edge = (selector: string) => page.locator(selector).first().evaluate((element) => `${getComputedStyle(element).outlineWidth} ${getComputedStyle(element).outlineStyle}`);
		expect(await edge(".gx-ds-create-portal .bp6-popover")).toBe("1px solid");
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		await page.getByRole("dialog", { name: "Choose a template" }).waitFor();
		expect(await edge(".bp6-dialog.gx-ds-templates")).toBe("1px solid");
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
