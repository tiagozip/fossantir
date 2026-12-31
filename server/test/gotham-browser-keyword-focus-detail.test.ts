import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps a visible keyboard focus indicator on the keyword filter", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const type = { apiName: "Entity", displayName: "Entity", pluralDisplayName: "Entities", primaryKey: "id", titleProperty: "name", properties: { id: { dataType: { type: "string" } }, name: { dataType: { type: "string" } } } };
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
		if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "one", source: "Entity/one", title: "Entity one", body: "Body", annotations: [] }] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [type] });
		if (path.startsWith("/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const input = page.getByRole("textbox", { name: "Keyword", exact: true });
		await input.waitFor();
		await page.keyboard.press("Tab");
		await input.focus();
		const focus = await input.evaluate((element) => {
			const style = getComputedStyle(element);
			return { visible: element.matches(":focus-visible"), outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineColor: style.outlineColor, boxShadow: style.boxShadow };
		});
		expect(focus).toEqual({ visible: true, outlineStyle: "solid", outlineWidth: "2px", outlineColor: "rgb(46, 114, 213)", boxShadow: "none" });
		const mode = page.getByRole("combobox", { name: "Keyword match mode" });
		await mode.focus();
		expect(await mode.evaluate((element) => ({ visible: element.matches(":focus-visible"), color: getComputedStyle(element).outlineColor, width: getComputedStyle(element).outlineWidth }))).toEqual({ visible: true, color: "rgb(46, 114, 213)", width: "2px" });
		await mode.selectOption("title only");
		expect(await mode.inputValue()).toBe("title only");
		await input.focus();
		await input.fill("case review");
		expect(await input.inputValue()).toBe("case review");
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await input.evaluate((element) => {
			const style = getComputedStyle(element);
			const filters = element.closest(".gx-br-filters");
			if (!filters) throw new Error("Missing filters");
			return { style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor, background: getComputedStyle(filters).backgroundColor };
		});
		expect(forced.style).toBe("solid");
		expect(forced.width).toBe("2px");
		expect(forced.color).not.toBe(forced.background);
		await mode.focus();
		const forcedMode = await mode.evaluate((element) => {
			const style = getComputedStyle(element);
			const filters = element.closest(".gx-br-filters");
			if (!filters) throw new Error("Missing filters");
			return { style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor, background: getComputedStyle(filters).backgroundColor };
		});
		expect(forcedMode.style).toBe("solid");
		expect(forcedMode.width).toBe("2px");
		expect(forcedMode.color).not.toBe(forcedMode.background);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
