import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const open = async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const state = { writes: 0, stored: { id: "a", title: "Alpha", body: "Some body text for tagging", annotations: [{ id: "t1", start: 0, end: 4, text: "Some", links: [] }] } };
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [state.stored] });
			if (path === "/gotham/api/v1/documents/a" && request.method === "PUT") {
				state.writes++;
				if (state.writes === 1) return Response.json({}, { status: 503 });
				state.stored = { ...state.stored, ...(await request.json()) };
				return Response.json(state.stored);
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	const page = await browser.newPage();
	await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
	const remove = page.getByRole("button", { name: "Delete annotation" }).first();
	await remove.waitFor();
	await remove.focus();
	await page.keyboard.press("Enter");
	await page.locator("[role=alert]").filter({ hasText: "Could not update the annotation" }).waitFor();
	return { state, page, close: async () => { await browser.close(); server.stop(true); } };
};

test("keeps keyboard focus on Delete annotation after a failed write and recovers on retry", async () => {
	const { state, page, close } = await open();
	try {
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Delete annotation");
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gx-br-note").length === 0);
		expect(state.writes).toBe(2);
		expect(state.stored.annotations.length).toBe(0);
		expect(await page.locator("[role=alert]").count()).toBe(0);
	} finally {
		await close();
	}
});

test("does not take focus back after the user moves it during a failed annotation write", async () => {
	const { page, close } = await open();
	try {
		await page.getByRole("textbox", { name: "Keyword", exact: true }).focus();
		await page.waitForTimeout(300);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Keyword");
	} finally {
		await close();
	}
});

test("returns focus to reader Actions after a failed Save or Tag and leaves an intentional move alone", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let writes = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Alpha", body: "Some body text for tagging", annotations: [] }] });
			if (path === "/gotham/api/v1/documents/a" && request.method === "PUT") {
				writes++;
				return Response.json({}, { status: 503 });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const actions = page.locator(".browser-reader-actions");
		await actions.waitFor();
		await actions.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Save", exact: true }).focus();
		await page.keyboard.press("Enter");
		await page.locator("[role=alert]").filter({ hasText: "Could not save the document" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.classList.contains("browser-reader-actions"));
		expect(writes).toBe(1);

		await page.evaluate(() => {
			const text = document.querySelector(".gx-br-body span")?.firstChild;
			if (!text) throw new Error("Missing body text");
			const range = document.createRange();
			range.setStart(text, 0);
			range.setEnd(text, 4);
			const selection = getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		const tag = page.getByRole("button", { name: "Tag", exact: true });
		await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".gx-br-doccard button.bp6-disabled"));
		await tag.focus();
		await page.keyboard.press("Enter");
		await page.locator("[role=alert]").filter({ hasText: "Could not tag the document" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.classList.contains("browser-reader-actions"));
		expect(writes).toBe(2);

		await page.locator(".browser-reader-actions").focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Save", exact: true }).focus();
		await page.keyboard.press("Enter");
		await page.getByRole("textbox", { name: "Keyword", exact: true }).focus();
		await page.waitForTimeout(300);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Keyword");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
