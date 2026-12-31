import { expect, test } from "bun:test";

const { chromium } = await import("playwright");

test("Copy link in the result menu copies the absolute permalink", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const puts: { annotations: { text: string; start: number; end: number }[] }[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/gotham/api/v1/documents/alpha" && request.method === "PUT") {
				puts.push(await request.json());
				return Response.json({ id: "alpha", title: "Alpha", ...(puts.at(-1) as object), updatedAt: new Date().toISOString() });
			}
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "alpha", title: "Alpha", body: "North delivered on time.", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: (text: string) => {
						(window as unknown as { __copied: string }).__copied = text;
						return Promise.resolve();
					},
				},
			});
		});
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const row = page.locator(".gx-br-result", { hasText: "Alpha" });
		await row.waitFor();
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		const copied = await page.evaluate(() => (window as unknown as { __copied: string }).__copied);
		expect(copied).toBe(`http://127.0.0.1:${server.port}/workspace/browser?document=alpha`);
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		const failure = page.getByRole("alert").filter({ hasText: "Could not copy the link" });
		await failure.waitFor({ timeout: 3000 });
		expect(await failure.isVisible()).toBe(true);
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.resolve() } }));
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		await failure.waitFor({ state: "detached" });
		expect(await failure.count()).toBe(0);
		const holdCopy = () => page.evaluate(() => {
			const delayed = Promise.withResolvers<void>();
			Object.assign(window, { rejectEarlierCopy: delayed.reject });
			Object.defineProperty(navigator, "clipboard", { value: { writeText: () => delayed.promise } });
		});
		const rejectCopy = () => page.evaluate(async () => {
			(window as Window & { rejectEarlierCopy: (error: Error) => void }).rejectEarlierCopy(new Error("Clipboard denied"));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		});
		const copy = async () => {
			await row.click({ button: "right" });
			await page.getByRole("menuitem", { name: "Copy link" }).click();
		};
		await holdCopy();
		await copy();
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.resolve() } }));
		await copy();
		await rejectCopy();
		expect(await failure.count()).toBe(0);

		await page.evaluate(() => history.pushState(null, "", "?document=alpha"));
		await holdCopy();
		await copy();
		await page.goBack();
		await rejectCopy();
		expect(await failure.count()).toBe(0);

		await holdCopy();
		await copy();
		await page.getByRole("textbox", { name: "Keyword" }).fill("unmatched");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.getByText("No matching documents.", { exact: true }).waitFor();
		await rejectCopy();
		expect(await failure.count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
