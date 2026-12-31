import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("uses a compact keyword operator while retaining native selection", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const own = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !own) throw new Error("Missing Browser fixture assets");
	const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
	const shell = await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text();
	const fonts = {
		400: "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23",
		600: "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11",
		700: "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885",
	};
	const fontCss = Object.keys(fonts).map((weight) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${weight}.woff2)}`).join("");
	const css = core + shell + fontCss + await own.text();
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
			for (const [weight, hash] of Object.entries(fonts)) {
				if (path === `/fonts/${weight}.woff2`) return new Response(Bun.file(new URL(`../../bundles/frontend/${hash}.woff2`, import.meta.url)), { headers: { "content-type": "font/woff2" } });
			}
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Sample", body: "Text", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		expect(await page.evaluate(async () => {
			await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 11px source-sans-pro`)));
			return [400, 600, 700].every((weight) => document.fonts.check(`${weight} 11px source-sans-pro`));
		})).toBe(true);
		const heading = page.getByText("Filters", { exact: true });
		expect(await heading.evaluate((el) => {
			const parent = el.parentElement;
			if (!parent) throw new Error("Missing filter heading");
			return { gap: getComputedStyle(parent).gap, size: getComputedStyle(parent).fontSize, icon: parent.querySelector("svg")?.getBoundingClientRect().width };
		})).toEqual({ gap: "4px", size: "10px", icon: 10 });
		expect(await heading.evaluate((element) => ({ weight: getComputedStyle(element).fontWeight, translate: getComputedStyle(element).translate, color: getComputedStyle(element).color }))).toEqual({ weight: "400", translate: "0px 1px", color: "rgb(95, 107, 124)" });
		const icon = page.locator(".gx-br-filters-head > .gx-icon");
		expect(await icon.evaluate((element) => ({ translate: getComputedStyle(element).translate, box: [element.getBoundingClientRect().x, element.getBoundingClientRect().y] }))).toEqual({ translate: "1px 1px", box: [7, 42] });
		const select = page.getByLabel("Keyword match mode");
		await select.waitFor();
		expect(await select.evaluate((el) => ({ height: el.getBoundingClientRect().height, background: getComputedStyle(el).backgroundColor, size: getComputedStyle(el).fontSize }))).toEqual({ height: 20, background: "rgba(0, 0, 0, 0)", size: "11px" });
		expect(await select.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(28, 33, 39)");
		const caret = page.locator(".gx-br-match .bp6-icon");
		expect(await caret.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(95, 107, 124)");
		await select.selectOption("title only");
		expect(await select.inputValue()).toBe("title only");
		for (const width of [121, 104]) {
			await page.locator(".gx-br-filters").evaluate((element, width) => { (element as HTMLElement).style.width = `${width}px`; }, width);
			const metrics = await select.evaluate((element) => {
				const select = element as HTMLSelectElement;
				const row = select.closest<HTMLElement>(".gx-br-field");
				const caret = select.parentElement?.querySelector(".bp6-icon");
				if (!row || !caret) throw new Error("Missing Keyword field");
				const style = getComputedStyle(select);
				const context = document.createElement("canvas").getContext("2d");
				if (!context) throw new Error("Missing text measurement context");
				context.font = `${style.fontSize} ${style.fontFamily}`;
				return { text: context.measureText(select.value).width, available: caret.getBoundingClientRect().left - select.getBoundingClientRect().left, scroll: row.scrollWidth, client: row.clientWidth, caret: caret.querySelector("svg")?.getBoundingClientRect().width };
			});
			expect(metrics.available).toBeGreaterThanOrEqual(metrics.text);
			expect(metrics.scroll).toBeLessThanOrEqual(metrics.client);
			expect(metrics.caret).toBe(10);
		}
		await page.locator(".gx-br-filters").evaluate((element) => { (element as HTMLElement).style.removeProperty("width"); });
		const input = page.getByRole("textbox", { name: "Keyword", exact: true });
		await input.fill("case review");
		expect(await input.evaluate((el) => ({ height: el.getBoundingClientRect().height, background: getComputedStyle(el).backgroundColor, size: getComputedStyle(el).fontSize }))).toEqual({ height: 23, background: "rgba(0, 0, 0, 0)", size: "11px" });
		expect(await input.inputValue()).toBe("case review");
		expect(await page.locator(".gx-br-filters > .bp6-input-group > .bp6-icon").evaluate((element) => getComputedStyle(element).color)).toBe("rgb(95, 107, 124)");
		await page.getByLabel("Pick types").click();
		await page.getByRole("menuitemcheckbox", { name: "Document" }).click();
		const tag = page.locator(".gx-br-filters .bp6-tag-input .bp6-tag");
		await tag.waitFor();
		expect(await tag.textContent()).toContain("Document");
		expect(await tag.evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color, size: getComputedStyle(el).fontSize }))).toEqual({ background: "rgb(230, 232, 234)", color: "rgb(52, 58, 64)", size: "10px" });
		const search = page.getByRole("button", { name: "Search" });
		expect(await search.evaluate((el) => ({ height: el.getBoundingClientRect().height, background: getComputedStyle(el).backgroundColor, size: getComputedStyle(el).fontSize }))).toEqual({ height: 20, background: "rgb(46, 114, 213)", size: "10px" });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
