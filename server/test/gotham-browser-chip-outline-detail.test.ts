import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps the annotation chip keyboard outline visible on the light note", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Sample", body: "Text", annotations: [{ id: "ann", start: 0, end: 4, text: "Text", links: [{ type: "entity", pk: "one", title: "Linked entity" }] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const chip = page.locator(".gx-br-tags .bp6-tag");
		await chip.waitFor();
		await page.mouse.move(0, 0);
		await page.keyboard.press("Tab");
		await chip.focus();
		expect(await chip.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
		const paint = await chip.evaluate((element) => {
			const note = element.closest(".gx-br-note");
			if (!note) throw new Error("Missing annotation note");
			const style = getComputedStyle(element);
			return { outline: style.outlineColor, width: style.outlineWidth, note: getComputedStyle(note).backgroundColor };
		});
		expect(paint).toEqual({ outline: "rgb(46, 114, 213)", width: "2px", note: "rgb(255, 255, 255)" });
		await page.getByRole("tab", { name: /Tags/ }).click();
		const tagsChip = page.locator(".gx-br-tags .bp6-tag");
		await page.keyboard.press("Tab");
		await tagsChip.focus();
		expect(await tagsChip.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).outlineColor === "rgb(46, 114, 213)")).toBe(true);
		const remove = tagsChip.getByRole("button", { name: "Remove tag" });
		await remove.hover();
		expect(await remove.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
		await page.mouse.move(0, 0);
		await tagsChip.focus();
		await page.keyboard.press("Tab");
		expect(await remove.evaluate((element) => ({ focused: element.matches(":focus-visible"), outline: getComputedStyle(element).outlineColor, width: getComputedStyle(element).outlineWidth }))).toEqual({ focused: true, outline: "rgb(46, 114, 213)", width: "2px" });
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const bounds = await tagsChip.evaluate((element) => {
				const style = getComputedStyle(element);
				const note = element.closest(".gx-br-note");
				if (!note) throw new Error("Missing annotation note");
				return { outline: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor, background: getComputedStyle(note).backgroundColor };
			});
			expect(bounds).toMatchObject({ outline: "solid", width: "1px" });
			expect(bounds.color).not.toBe(bounds.background);
		}
		await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
		const forcedRemove = await remove.evaluate((element) => ({ outline: getComputedStyle(element).outlineColor, width: getComputedStyle(element).outlineWidth }));
		expect(forcedRemove.width).toBe("2px");
		expect(forcedRemove.outline).not.toBe("rgb(255, 255, 255)");
		await tagsChip.focus();
		const forced = await tagsChip.evaluate((element) => {
			const note = element.closest(".gx-br-note");
			if (!note) throw new Error("Missing annotation note");
			const style = getComputedStyle(element);
			return { outline: style.outlineColor, width: style.outlineWidth, note: getComputedStyle(note).backgroundColor };
		});
		expect(forced.width).toBe("2px");
		expect(forced.outline).not.toBe(forced.note);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
