import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([1165, 320])("shows one current outline location after keyboard navigation at %d px", async (width) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = `${(await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n")}\n@font-face{font-family:source-sans-pro;src:url(/font.woff2);font-weight:400}@font-face{font-family:source-sans-pro;src:url(/semibold.woff2);font-weight:600}`;
	const dossier = { id: "report", title: "Outline check", content: [{ type: "h1", spans: [{ text: "Overview" }] }, { type: "h2", spans: [{ text: "Notes" }] }, { type: "h3", spans: [{ text: "Details" }] }] };
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/semibold.woff2") return new Response(Bun.file(`${root}/bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2`));
			if (path === "/font.woff2") return new Response(Bun.file(`${root}/bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2`));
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
		expect(await page.evaluate(() => document.compatMode)).toBe("CSS1Compat");
		const outline = page.getByRole("navigation", { name: "Outline" });
		const current = outline.locator('[aria-current="location"]');
		await current.filter({ hasText: "Overview" }).waitFor();
		expect(await page.evaluate(async () => {
			const [face] = await document.fonts.load("12px source-sans-pro", "Outline check");
			const [semibold] = await document.fonts.load("600 13.25px source-sans-pro", "Outline check");
			return face?.status === "loaded" ? semibold?.status : face?.status;
		})).toBe("loaded");
		expect(await outline.locator(".gx-ds-outline-title").evaluate((title) => {
			const style = getComputedStyle(title);
			return [style.paddingLeft, style.lineHeight, style.letterSpacing, style.fontWeight, style.textRendering, title.getBoundingClientRect().height];
		})).toEqual(["13.25px", "12px", "-0.3px", "600", "geometricprecision", 15]);
		expect(await outline.getByRole("button").evaluateAll((rows) => rows.map((row) => {
			const style = getComputedStyle(row);
			const label = row.querySelector(".bp6-button-text") ?? row;
			return [style.fontSize, style.paddingLeft, getComputedStyle(label).transform, row.getBoundingClientRect().height];
		}))).toEqual([["12px", "29px", "matrix(1, 0, 0, 1, -0.875, 1.5)", 22], ["12px", "22px", "matrix(1.03, 0, 0, 1.08, -1.25, 1.5)", 21.625], ["12px", "34px", "matrix(1, 0, 0, 1, 0, 1)", 22]]);
		const notes = outline.getByRole("button", { name: "Notes" });
		expect(await notes.locator(".bp6-button-text").evaluate((el) => [getComputedStyle(el).letterSpacing, getComputedStyle(el).textRendering])).toEqual(["0.15px", "geometricprecision"]);
		const label = notes.locator(".bp6-button-text");
		const inactiveLabel = await label.boundingBox();
		expect(await label.evaluate((el) => {
			const text = document.createRange();
			text.selectNodeContents(el);
			const ink = text.getBoundingClientRect();
			const row = el.closest("button")?.getBoundingClientRect();
			return !!row && ink.top >= row.top && ink.bottom <= row.bottom && ink.left >= row.left && ink.right <= row.right;
		})).toBe(true);
		await notes.press("Enter");
		await current.filter({ hasText: "Notes" }).waitFor();
		expect(inactiveLabel).not.toBeNull();
		expect(await label.boundingBox()).toEqual(inactiveLabel);
		const markerOffset = (row: Element) => {
			const marker = getComputedStyle(row, "::before");
			return Number.parseFloat(marker.top) + Number.parseFloat(marker.marginTop);
		};
		expect(await current.evaluate(markerOffset)).toBe(4.5);
		await outline.getByRole("button", { name: "Overview" }).press("Enter");
		await page.getByLabel("Dossier text").locator("h2", { hasText: "Notes" }).click();
		await current.filter({ hasText: "Notes" }).waitFor();
		expect(await current.count()).toBe(1);
		expect(await notes.evaluate((el) => ({ left: getComputedStyle(el, "::before").left, width: getComputedStyle(el, "::before").width, background: getComputedStyle(el, "::before").backgroundImage }))).toEqual({ left: "-8.25px", width: "12px", background: "radial-gradient(1.8px 2px at 6.35px 6.18px, rgb(62, 92, 118) 100%, rgb(253, 255, 255) 180%, rgb(255, 255, 255) 290%)" });
		await page.getByRole("combobox", { name: "Text style" }).selectOption("p");
		await notes.waitFor({ state: "hidden" });
		await outline.getByRole("button", { name: "Details" }).press("Enter");
		await current.filter({ hasText: "Details" }).waitFor();
		expect(await current.evaluate(markerOffset)).toBe(4.5);
		await outline.getByRole("button", { name: "Overview" }).press("Enter");
		await current.filter({ hasText: "Overview" }).waitFor();
		expect(await current.count()).toBe(1);
		const longHeading = `Long heading ${"unbroken".repeat(60)}`;
		await page.getByLabel("Dossier text").evaluate((editor, text) => {
			const heading = document.createElement("h2");
			heading.textContent = text;
			editor.append(heading);
			editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
		}, longHeading);
		const longRow = outline.getByRole("button", { name: longHeading, exact: true });
		await longRow.waitFor();
		expect(await longRow.getAttribute("title")).toBe(longHeading);
		expect(await longRow.locator(".bp6-button-text").evaluate((el) => {
			const label = el.getBoundingClientRect();
			const row = el.closest("button")?.getBoundingClientRect();
			const style = getComputedStyle(el);
			return !!row && label.left >= row.left && label.right <= row.right && style.overflow === "hidden" && style.textOverflow === "ellipsis";
		})).toBe(true);
		expect(await outline.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		await longRow.press("Enter");
		await current.filter({ hasText: longHeading }).waitFor();
		expect(await current.count()).toBe(1);
		expect(await current.evaluate(markerOffset)).toBe(4.5);
	} finally {
		await browser?.close();
		await server.stop(true);
	}
});
