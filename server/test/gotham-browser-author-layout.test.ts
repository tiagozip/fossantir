import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("contains long annotation authors and keeps the full display name available", async () => {
	const name = `Author-${"unbroken".repeat(80)}`;
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "document", title: "Report", body: "Document text", annotations: [{ id: "ann", start: 0, end: 8, text: "Document", links: [], by: "author" }] }] });
			if (path === "/gotham/api/users/resolve") return Response.json({ data: { author: { id: "author", username: "author", displayName: name, email: "", initials: "A" } } });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const row = page.locator(".gx-br-by");
		const label = row.locator(":scope > span:last-child");
		await label.getByText(name, { exact: true }).waitFor();
		const bounds = await label.evaluate((element) => {
			const row = element.closest<HTMLElement>(".gx-br-by");
			const note = element.closest<HTMLElement>(".gx-br-note");
			const actions = note?.querySelector<HTMLElement>(".gx-br-note-actions");
			if (!row || !note || !actions) throw new Error("Missing annotation parts");
			return { noteWidth: note.clientWidth, noteScroll: note.scrollWidth, rowRight: row.getBoundingClientRect().right, noteRight: note.getBoundingClientRect().right, labelWidth: element.clientWidth, labelScroll: element.scrollWidth, actionsRight: actions.getBoundingClientRect().right };
		});
		expect(bounds.noteScroll).toBeLessThanOrEqual(bounds.noteWidth);
		expect(bounds.rowRight).toBeLessThanOrEqual(bounds.noteRight);
		expect(bounds.actionsRight).toBeLessThanOrEqual(bounds.noteRight);
		expect(bounds.labelScroll).toBeGreaterThan(bounds.labelWidth);
		expect(await label.textContent()).toBe(name);
		expect(await label.getAttribute("title")).toBe(name);
		for (const width of [1171, 768, 640, 320]) {
			await page.setViewportSize({ width, height: 615 });
			await page.getByRole("button", { name: "Tag object" }).click();
			const cancel = page.getByRole("button", { name: "Cancel tagging" });
			const input = page.getByRole("combobox", { name: "Search objects to link" });
			expect(await input.evaluate((element) => ({ color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor }))).toEqual({ color: "rgb(28, 33, 39)", background: "rgb(255, 255, 255)" });
			expect(await page.locator(".gx-br-note-actions .gx-object-search > .bp6-icon").evaluate((element) => getComputedStyle(element).color)).toBe("rgb(95, 107, 124)");
			await input.fill("Harbor");
			expect(await input.inputValue()).toBe("Harbor");
			await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search objects to link" && getComputedStyle(document.activeElement).boxShadow.includes("rgb(45, 114, 210)"));
			const picker = await cancel.evaluate((button) => {
				const actions = button.closest(".gx-br-note-actions");
				const input = actions?.querySelector("input");
				if (!actions || !input) throw new Error("Missing annotation picker");
				return { width: actions.clientWidth, scroll: actions.scrollWidth, inputWidth: input.getBoundingClientRect().width, inputRight: input.getBoundingClientRect().right, cancelLeft: button.getBoundingClientRect().left, cancelRight: button.getBoundingClientRect().right, actionsRight: actions.getBoundingClientRect().right };
			});
			expect(picker.scroll).toBeLessThanOrEqual(picker.width);
			expect(picker.inputWidth).toBeGreaterThan(0);
			expect(picker.inputRight).toBeLessThanOrEqual(picker.cancelLeft);
			expect(picker.cancelRight).toBeLessThanOrEqual(picker.actionsRight);
			await cancel.click();
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
