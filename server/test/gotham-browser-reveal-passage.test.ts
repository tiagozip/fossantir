import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const body = `${"Filler line.\n".repeat(80)}South delivered late.\n${"More filler.\n".repeat(40)}`;
const start = body.indexOf("South");

test("a tag quote reveals and focuses its passage in the document", async () => {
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
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Review", body, annotations: [{ id: "a1", start, end: start + 5, text: "South", links: [] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 400 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.locator(".gx-br-quote").click();
		await page.getByRole("tab", { name: "Document" }).waitFor();
		await page.waitForFunction(() => window.document.activeElement?.id === "browser-mark-a1");
		expect(await page.getByRole("tab", { name: "Document" }).getAttribute("aria-selected")).toBe("true");
		const inView = await page.locator("#browser-mark-a1").evaluate((el) => {
			const pane = el.closest(".gx-br-pane");
			if (!pane) throw new Error("Missing reader pane");
			const mark = el.getBoundingClientRect();
			const view = pane.getBoundingClientRect();
			return mark.top >= view.top - 1 && mark.bottom <= view.bottom + 1;
		});
		expect(inView).toBe(true);
		expect(await page.locator("#browser-mark-a1").getAttribute("class")).toContain("gx-active");

		await page.getByRole("tab", { name: "Overview" }).click();
		await page.locator(".gx-br-quote").click();
		await page.locator("#browser-mark-a1").waitFor();
		await page.waitForFunction(() => window.document.activeElement?.id === "browser-mark-a1");
		expect(await page.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
		expect(await page.locator(".gx-br-note.gx-active").count()).toBe(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
});

test("a linked object drags as a dossier link and opens in a new tab on ctrl or cmd click", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const link = { type: "Supplier", pk: "north/south & co", title: "North South" };
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Review", body: "North delivered.", annotations: [{ id: "a1", start: 0, end: 5, text: "North", links: [link] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.getByRole("button", { name: "View all 1", exact: true }).focus();
		await page.keyboard.press("Enter");
		const links = page.getByRole("tab", { name: /^Links/, selected: true });
		expect(await links.evaluate((tab) => tab === document.activeElement)).toBe(true);
		const dragged = await page.locator(".gx-br-objlink").evaluate((button) => {
			const transfer = new DataTransfer();
			button.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }));
			return { draggable: (button as HTMLElement).draggable, uri: transfer.getData("text/uri-list"), text: transfer.getData("text/plain") };
		});
		expect(dragged.draggable).toBe(true);
		expect(dragged.text).toBe("North South");
		const url = new URL(dragged.uri);
		expect(url.pathname).toBe("/workspace/dossier");
		expect(url.searchParams.get("object")).toBe("Supplier/north/south & co");
		const opened: string[] = [];
		await page.exposeFunction("recordOpen", (href: string) => opened.push(href));
		await page.evaluate(() => {
			window.open = ((href: string) => {
				(window as unknown as { recordOpen: (h: string) => void }).recordOpen(String(href));
				return null;
			}) as typeof window.open;
		});
		await page.locator(".gx-br-objlink").click({ modifiers: ["ControlOrMeta"] });
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.locator(".gx-br-tags .bp6-tag").click({ modifiers: ["ControlOrMeta"] });
		await page.waitForFunction(() => true);
		expect(opened).toHaveLength(2);
		for (const href of opened) expect(new URL(href, "http://x").searchParams.get("object")).toBe("Supplier/north/south & co");
		expect(new URL(page.url()).pathname).toBe("/workspace/browser");
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Review");
	} finally {
		await browser.close();
		server.stop(true);
	}
});

test("keyboard deletes and tag removals keep focus inside the annotation list", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const link = { type: "Supplier", pk: "north", title: "North supplier" };
	const stored = { id: "doc", title: "Review", body: "North and South delivered.", annotations: [{ id: "a1", start: 0, end: 5, text: "North", links: [link] }, { id: "a2", start: 10, end: 15, text: "South", links: [] }] };
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [stored] });
			if (path === "/gotham/api/v1/documents/doc" && request.method === "PUT") {
				Object.assign(stored, await request.json());
				return Response.json(stored);
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.getByRole("tab", { name: /^Tags/ }).click();
		const activeId = () => page.evaluate(() => window.document.activeElement?.id ?? window.document.activeElement?.tagName);

		await page.locator(".gx-br-tags .bp6-tag-remove").focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => window.document.activeElement?.id === "browser-tag-a1");
		expect(stored.annotations[0].links).toHaveLength(0);
		expect(new URL(page.url()).pathname).toBe("/workspace/browser");

		await page.locator("#browser-delete-a1").focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => window.document.activeElement?.id === "browser-tag-a2");
		expect(stored.annotations.map((a) => a.id)).toEqual(["a2"]);

		await page.locator("#browser-delete-a2").focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => window.document.activeElement?.getAttribute("role") === "tab");
		expect(stored.annotations).toHaveLength(0);
		expect(await page.evaluate(() => window.document.activeElement?.textContent)).toContain("Tags");
		expect(await activeId()).not.toBe("BODY");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
