import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { civilianTemplate } from "../../web/gotham/slides-template";

const output = process.env.SLIDES_SELECTED_CAPTURE;

test.skipIf(!output)("capture selected Slides row with explicit completion controls", async () => {
	if (!output) throw new Error("set SLIDES_SELECTED_CAPTURE to an existing scratch directory");
	const root = `${import.meta.dir}/../..`;
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-detail.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const faces = [
		[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
		[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
		[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
	] as const;
	const fonts = faces.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};font-display:swap;src:url(/fonts/${hash}.woff2) format("woff2")}`).join("");
	const css = fonts + (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/slides.css", "web/gotham/slides-conditional.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const url = new URL(request.url);
		const font = faces.find(([, hash]) => url.pathname === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (url.pathname === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (url.pathname === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (url.pathname.endsWith("/objectTypes")) return Response.json({ data: [] });
		const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "a", kind: "text", title: "Situation", body: "" }, { id: "b", kind: "text", title: "Preliminary information", body: "" }] };
		const templateDeck = { id: "deck-template", title: "Community briefing", slides: [{ id: "a", kind: "text", title: "Facility readiness", body: "", template: { definition: civilianTemplate(), values: { summary: "Facility update", includeActions: true, owner: "Coordinator", priority: "Urgent", notes: "" } } }, { id: "b", kind: "text", title: "Next steps", body: "" }] };
		if (url.pathname === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (url.pathname === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		if (url.pathname === "/gotham/api/v1/decks/deck-template") return Response.json(templateDeck);
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 676 }, deviceScaleFactor: 1 });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator(".gx-sl-section").first().waitFor();
		await page.evaluate(async () => { await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 13px source-sans-pro`))); await document.fonts.ready; });
		await page.mouse.move(900, 600);
		const row = page.locator(".gx-sl-section").first();
		expect(await row.getAttribute("aria-pressed")).toBe("true");
		expect(await row.locator('[aria-label="Complete"]').count()).toBe(0);
		console.log(`selected row incomplete: ${JSON.stringify(await row.boundingBox())}`);
		await page.screenshot({ path: `${output}/incomplete.png` });
		await page.locator("#gx-sl-f-body").fill("Summary");
		await row.locator('[aria-label="Complete"]').waitFor();
		expect(await row.getAttribute("aria-pressed")).toBe("true");
		expect(await row.locator('[aria-label="Complete"]').count()).toBe(1);
		console.log(`selected row complete: ${JSON.stringify(await row.boundingBox())}`);
		await page.mouse.move(900, 600);
		await page.screenshot({ path: `${output}/complete.png` });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-template`);
		await page.locator("#gx-sl-f-title").waitFor();
		const templateRow = page.locator(".gx-sl-section").first();
		expect(await templateRow.getAttribute("aria-pressed")).toBe("true");
		expect(await templateRow.locator('[aria-label="Complete"]').count()).toBe(0);
		expect(await templateRow.locator(".gx-sl-conditional-outline span").count()).toBe(2);
		console.log(`selected template incomplete: ${JSON.stringify(await templateRow.boundingBox())}`);
		await page.mouse.move(900, 600);
		await page.screenshot({ path: `${output}/template-incomplete.png` });
		await page.getByLabel("Urgent action details").fill("Post temporary ramp notice");
		await templateRow.locator('[aria-label="Complete"]').waitFor();
		expect(await templateRow.getAttribute("aria-pressed")).toBe("true");
		expect(await templateRow.locator(".gx-sl-conditional-outline span").count()).toBe(2);
		console.log(`selected template complete: ${JSON.stringify(await templateRow.boundingBox())}`);
		await page.mouse.move(900, 600);
		await page.screenshot({ path: `${output}/template-complete.png` });
		await page.locator(".gx-sl-section").nth(1).click();
		expect(await templateRow.getAttribute("aria-pressed")).toBe("false");
		expect(await templateRow.locator('[aria-label="Complete"]').count()).toBe(1);
		expect(await templateRow.locator(".gx-sl-conditional-outline span").count()).toBe(2);
		await page.mouse.move(900, 600);
		await page.screenshot({ path: `${output}/template-complete-unselected.png` });
		await templateRow.click();
		expect(await templateRow.getAttribute("aria-pressed")).toBe("true");
		expect(await templateRow.locator('[aria-label="Complete"]').count()).toBe(1);
		await page.mouse.move(900, 600);
		await page.screenshot({ path: `${output}/template-complete-reselected.png` });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
