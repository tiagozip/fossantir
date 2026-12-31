import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("shows keyboard focus on the Type filter before and after a chip is selected", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const [jsText, cssText, blueprint, gotham] = await Promise.all([
		script.text(),
		style.text(),
		Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text(),
		Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	]);
	const html = `<!doctype html><html class="bp6-dark"><head><style>${blueprint}${gotham}${cssText}</style></head><body class="bp6-dark"><div id="root"></div><script>${jsText}</script></body></html>`;
	const type = { apiName: "Entity", displayName: "Entity", pluralDisplayName: "Entities", primaryKey: "id", titleProperty: "name", properties: { id: { dataType: { type: "string" } }, name: { dataType: { type: "string" } } } };
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "one", source: "Entity/one", title: "Entity one", body: "Body", annotations: [] }] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [type] });
		if (path.startsWith("/api/")) return Response.json({ data: [] });
		return new Response(html, { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const input = page.locator(".gx-br-filters .bp6-input-ghost");
		const field = page.locator(".gx-br-filters .bp6-tag-input");
		await input.waitFor();
		await page.keyboard.press("Tab");
		await input.focus();
		expect(await input.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
		const focus = () => field.evaluate((element) => {
			const style = getComputedStyle(element);
			return { style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor };
		});
		expect(await focus()).toEqual({ style: "solid", width: "2px", color: "rgb(46, 114, 213)" });
		await page.getByRole("button", { name: "Pick types" }).click();
		await page.getByRole("menuitemcheckbox", { name: "Entity", exact: true }).click();
		await page.keyboard.press("Escape");
		expect(await page.locator(".gx-br-filters .bp6-tag").first().textContent()).toBe("Entity");
		await page.keyboard.press("Tab");
		await input.focus();
		expect(await focus()).toEqual({ style: "solid", width: "2px", color: "rgb(46, 114, 213)" });
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await focus();
		expect(forced.style).toBe("solid");
		expect(forced.width).toBe("2px");
		expect(forced.color).not.toBe("rgb(255, 255, 255)");
		await page.emulateMedia({ forcedColors: "none" });
		const remove = field.getByRole("button", { name: "Remove tag" });
		await remove.hover();
		expect(await remove.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(52, 58, 64)");
		await page.mouse.move(0, 0);
		await page.keyboard.press("Tab");
		await remove.focus();
		const removeFocus = () => remove.evaluate((element) => {
			const style = getComputedStyle(element);
			return { visible: element.matches(":focus-visible"), style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor };
		});
		expect(await removeFocus()).toEqual({ visible: true, style: "solid", width: "2px", color: "rgb(46, 114, 213)" });
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const chipEdge = await page.locator(".gx-br-filters .bp6-tag").first().evaluate((element) => {
				const style = getComputedStyle(element);
				const aside = element.closest(".gx-br-filters");
				if (!aside) throw new Error("Missing filters aside");
				return { outline: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor, background: getComputedStyle(aside).backgroundColor };
			});
			expect(chipEdge).toMatchObject({ outline: "solid", width: "1px" });
			expect(chipEdge.color).not.toBe(chipEdge.background);
		}
		const forcedRemove = await removeFocus();
		expect(forcedRemove).toMatchObject({ visible: true, style: "solid", width: "2px" });
		expect(forcedRemove.color).not.toBe(await field.evaluate((element) => getComputedStyle(element.closest(".gx-br-filters") as Element).backgroundColor));
	} finally {
		await browser.close();
		server.stop(true);
	}
});
