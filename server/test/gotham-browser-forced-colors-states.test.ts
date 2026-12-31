import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
if (!built.success) throw new Error(built.logs.map(String).join("\n"));
const script = built.outputs.find((output) => output.path.endsWith(".js"));
const style = built.outputs.find((output) => output.path.endsWith(".css"));
if (!script || !style) throw new Error("Missing Browser assets");

test.each(["normal", "forced colors"] as const)("preserves Browser selection and focus cues in %s", async (mode) => {
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") {
				return Response.json({
					data: [
						{ id: "a", title: "Alpha", body: "North supplier report", annotations: [{ id: "n1", start: 0, end: 5, text: "North", links: [] }] },
						{ id: "b", title: "Beta", body: "South supplier report", annotations: [] },
					],
				});
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		if (mode === "normal") {
			const firstRow = page.locator(".gx-br-result").first();
			await page.emulateMedia({ reducedMotion: "reduce" });
			expect(await firstRow.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
			expect(await page.locator(".gx-br-mark").evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
			await page.emulateMedia({ reducedMotion: "no-preference" });
			const lastRow = page.locator(".gx-br-result").last();
			await firstRow.waitFor();
			await page.keyboard.press("Tab");
			await firstRow.focus();
			expect(await firstRow.evaluate((el) => ({ outlineColor: getComputedStyle(el).outlineColor, outlineOffset: getComputedStyle(el).outlineOffset, boxShadow: getComputedStyle(el).boxShadow }))).toEqual({ outlineColor: "rgb(46, 114, 213)", outlineOffset: "-2px", boxShadow: "rgb(76, 144, 240) 3px 0px 0px 0px inset" });
			await lastRow.click();
			await page.keyboard.press("Tab");
			await lastRow.focus();
			expect(await lastRow.evaluate((el) => ({ outlineColor: getComputedStyle(el).outlineColor, outlineOffset: getComputedStyle(el).outlineOffset, boxShadow: getComputedStyle(el).boxShadow }))).toEqual({ outlineColor: "rgb(46, 114, 213)", outlineOffset: "-2px", boxShadow: "rgb(76, 144, 240) 3px 0px 0px 0px inset" });
			await firstRow.click();
			await page.keyboard.press("Tab");
			const sortBtn = page.locator(".gx-br-sortby");
			await sortBtn.focus();
			expect(await sortBtn.evaluate((el) => getComputedStyle(el).outlineColor)).toBe("rgb(46, 114, 213)");
			const bulkBtn = page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true });
			await bulkBtn.focus();
			expect(await bulkBtn.evaluate((el) => getComputedStyle(el).outlineColor)).toBe("rgb(46, 114, 213)");
			return;
		}
		await page.emulateMedia({ forcedColors: "active" });
		await page.evaluate(() => document.documentElement.classList.add("bp6-focus-disabled"));
		const activeRow = page.locator(".gx-br-result.gx-active");
		const idleRow = page.locator(".gx-br-result:not(.gx-active)");
		await activeRow.waitFor();
		await activeRow.click();
		const activeRowStyle = await activeRow.evaluate((el) => ({ afterBorder: getComputedStyle(el, "::after").borderTopWidth, borderLeftWidth: getComputedStyle(el).borderLeftWidth, height: el.getBoundingClientRect().height, pointerMode: document.documentElement.classList.contains("bp6-focus-disabled"), focused: document.activeElement === el }));
		const idleRowStyle = await idleRow.evaluate((el) => ({ afterBorder: getComputedStyle(el, "::after").borderTopWidth, borderLeftWidth: getComputedStyle(el).borderLeftWidth, height: el.getBoundingClientRect().height }));
		expect(activeRowStyle).toEqual({ afterBorder: "2px", borderLeftWidth: "3px", height: idleRowStyle.height, pointerMode: true, focused: true });
		expect(idleRowStyle.borderLeftWidth).toBe("0px");

		await page.locator(".gx-br-mark").click();
		const activeMark = page.locator(".gx-br-mark.gx-active");
		const activeNote = page.locator(".gx-br-note.gx-active");
		await activeNote.waitFor();
		expect(await activeMark.evaluate((el) => ({ line: getComputedStyle(el).textDecorationLine, thickness: getComputedStyle(el).textDecorationThickness }))).toEqual({ line: "underline", thickness: "2px" });
		expect(await activeNote.evaluate((el) => ({ outlineStyle: getComputedStyle(el).outlineStyle, outlineWidth: getComputedStyle(el).outlineWidth }))).toEqual({ outlineStyle: "solid", outlineWidth: "2px" });

		await page.getByRole("button", { name: "Tag object" }).click();
		const searchInput = page.getByRole("combobox", { name: "Search objects to link" });
		await searchInput.waitFor();
		expect(await searchInput.evaluate((el) => { const wrapper = el.closest<HTMLElement>(".gx-object-search"); return { focused: document.activeElement === el, outlineStyle: wrapper ? getComputedStyle(wrapper).outlineStyle : "", outlineWidth: wrapper ? getComputedStyle(wrapper).outlineWidth : "" }; })).toEqual({ focused: true, outlineStyle: "solid", outlineWidth: "2px" });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
