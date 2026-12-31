import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([1165, 320])("uses light editor hover and focus rings in the outline and style select at %d px", async (width) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const dossier = { id: "report", title: "Focus check", content: [{ type: "h1", spans: [{ text: "Overview" }] }, { type: "h2", spans: [{ text: "Notes" }] }] };
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers/report") return Response.json(dossier);
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh;padding-top:27px"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		await page.goto(`http://localhost:${server.port}/workspace/dossier?dossier=report`);
		const outline = page.getByRole("navigation", { name: "Outline" });
		const notes = outline.getByRole("button", { name: "Notes" });
		await notes.waitFor();
		const ring = (el: Element) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineColor, el.matches(":focus-visible")];
		const rail = await outline.evaluate((el) => getComputedStyle(el.closest(".gx-ds") ?? el).backgroundColor);
		expect(rail).toBe("rgb(255, 255, 255)");
		await notes.hover();
		expect(await notes.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(229, 232, 235)");
		await page.mouse.move(width - 2, 690);
		expect(await notes.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
		const select = page.getByRole("combobox", { name: "Text style" });
		await select.focus();
		await page.keyboard.press("Shift");
		expect(await select.evaluate(ring)).toEqual(["solid", "rgb(45, 114, 210)", true]);
		const overview = outline.getByRole("button", { name: "Overview" });
		await overview.focus();
		await page.keyboard.press("Tab");
		expect(await notes.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await notes.evaluate(ring)).toEqual(["solid", "rgb(45, 114, 210)", true]);
		expect(await outline.locator('[aria-current="location"]').count()).toBe(1);
		await page.emulateMedia({ forcedColors: "active" });
		const current = outline.locator('[aria-current="location"]');
		const marker = await current.evaluate((el) => {
			const style = getComputedStyle(el, "::before");
			return { fill: style.backgroundColor, image: style.backgroundImage, border: style.borderTopWidth, radius: style.borderRadius };
		});
		expect(marker.fill).not.toBe("rgba(0, 0, 0, 0)");
		expect(marker.image).toBe("none");
		expect(marker.border).toBe("3px");
		expect(marker.radius).toBe("50%");
		await page.emulateMedia({ forcedColors: "none" });
		expect(await current.evaluate((el) => getComputedStyle(el, "::before").backgroundImage)).toContain("radial-gradient");
	} finally {
		await browser?.close();
		await server.stop(true);
	}
}, 240_000);
