import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const settle = async <T>(read: () => Promise<T> | T, want: T) => {
	const until = Date.now() + 10000;
	let value = await read();
	while (JSON.stringify(value) !== JSON.stringify(want) && Date.now() < until) {
		await Bun.sleep(50);
		value = await read();
	}
	return value;
};

test("marks every applied keyword hit in the reader body and keeps tag offsets", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const own = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !own) throw new Error("Missing Browser fixture assets");
	const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
	const shell = await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text();
	const css = core + shell + (await own.text());
	const body = "Ivory shipment left the port. The ivory was seized. No IVORY remained.";
	const saves: { annotations: { start: number; end: number; text: string }[] }[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Seizure report", body, annotations: [] }, { id: "other", title: "Weather", body: "Clear skies over the harbour all week.\nA later bulletin said a second ivory cargo was found.", annotations: [] }] });
			if (path === "/gotham/api/v1/documents/doc" && request.method === "PUT") {
				const next = await request.json();
				saves.push(next);
				return Response.json({ id: "doc", title: "Seizure report", body, annotations: [], ...next });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const hits = page.locator(".gx-br-body .gx-br-body-hit");
		await page.locator(".gx-br-body").waitFor();
		expect(await hits.count()).toBe(0);
		await page.getByRole("textbox", { name: "Keyword", exact: true }).fill("ivory");
		await page.getByRole("button", { name: "Search" }).click();
		expect(await settle(() => hits.allTextContents(), ["Ivory", "ivory", "IVORY"])).toEqual(["Ivory", "ivory", "IVORY"]);
		expect(await page.locator(".gx-br-body").textContent()).toBe(body);
		const deep = page.locator(".gx-br-result").filter({ hasText: "Weather" }).locator(".gx-br-prop > span:last-child");
		expect(await deep.textContent()).toBe("…later bulletin said a second ivory cargo was found.");
		expect(await deep.locator(".gx-br-hit").textContent()).toBe("ivory");
		const paint = await hits.first().evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color, parent: getComputedStyle(el.parentElement as HTMLElement).color }));
		expect(paint.background).toBe("rgba(251, 179, 96, 0.45)");
		expect(paint.color).toBe(paint.parent);
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await hits.first().evaluate((el) => ({ hit: getComputedStyle(el).backgroundColor, page: getComputedStyle(el.closest(".gx-br-body") as HTMLElement).backgroundColor }));
		expect(forced.hit).not.toBe(forced.page);
		expect(forced.hit).not.toBe("rgba(0, 0, 0, 0)");
		const listHit = await page.locator(".gx-br-result .gx-br-hit").first().evaluate((el) => ({ hit: getComputedStyle(el).backgroundColor, row: getComputedStyle(el.closest(".gx-br-result") as HTMLElement).backgroundColor }));
		expect(listHit.hit).not.toBe(listHit.row);
		expect(listHit.hit).not.toBe("rgba(0, 0, 0, 0)");
		await page.emulateMedia({ forcedColors: "none" });
		await hits.nth(1).evaluate((el) => {
			const range = document.createRange();
			range.selectNodeContents(el);
			const selection = getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
		});
		await page.locator(".gx-br-body").dispatchEvent("mouseup");
		await page.getByRole("button", { name: "Tag", exact: true }).click();
		expect(await settle(() => saves.length, 1)).toBe(1);
		const start = body.indexOf("ivory");
		expect(saves[0].annotations[0]).toMatchObject({ start, end: start + 5, text: "ivory" });
		expect(await settle(() => page.locator(".gx-br-body .gx-br-mark").textContent(), "ivory")).toBe("ivory");
		expect(await page.locator(".gx-br-body .gx-br-mark .gx-br-body-hit").count()).toBe(1);
		expect(await page.locator(".gx-br-body").textContent()).toBe(body);
		await page.getByLabel("Keyword match mode").selectOption("title only");
		await page.getByRole("textbox", { name: "Keyword", exact: true }).fill("seizure");
		await page.getByRole("button", { name: "Search" }).click();
		expect(await settle(() => page.locator(".gx-br-result").count(), 1)).toBe(1);
		expect(await hits.count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
