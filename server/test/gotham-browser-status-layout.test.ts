import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps long editor metadata inside the document header without hiding Tag", async () => {
	const name = `Editor-${"unbroken".repeat(80)}`;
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
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "document", title: "Report", body: "Tagged body", annotations: [{ id: "ann", start: 0, end: 6, text: "Tagged", links: [] }], updatedBy: "editor" }] });
			if (path === "/gotham/api/users/resolve") return Response.json({ data: { editor: { id: "editor", username: "editor", displayName: name, email: "", initials: "E" } } });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const status = page.locator(".gx-br-status");
		await status.waitFor();
		expect(await status.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(95, 107, 124)");
		await status.getByText(name, { exact: false }).waitFor();
		const box = await status.evaluate((element) => {
			const header = element.closest<HTMLElement>(".gx-br-card-head");
			const tag = header?.querySelector<HTMLElement>("button");
			if (!header || !tag) throw new Error("Missing document header or tag button");
			return { width: header.clientWidth, scroll: header.scrollWidth, statusWidth: element.clientWidth, statusScroll: element.scrollWidth, statusRight: element.getBoundingClientRect().right, tagLeft: tag.getBoundingClientRect().left, tagRight: tag.getBoundingClientRect().right, headerRight: header.getBoundingClientRect().right, tagText: tag.textContent };
		});
		expect(box.scroll).toBeLessThanOrEqual(box.width);
		expect(box.statusScroll).toBeGreaterThan(box.statusWidth);
		expect(box.statusRight).toBeLessThanOrEqual(box.tagLeft);
		expect(box.tagRight).toBeLessThanOrEqual(box.headerRight);
		expect(box.tagText).toBe("Tag");
		expect(await status.textContent()).toBe(`Edited by ${name}`);
		expect(await status.getAttribute("title")).toBe(`Edited by ${name}`);
		expect(await status.getAttribute("role")).toBeNull();
		await page.setViewportSize({ width: 768, height: 615 });
		await page.locator(".gx-br-mark").evaluate((mark) => {
			const range = document.createRange();
			range.selectNodeContents(mark);
			const selection = getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		await page.getByRole("button", { name: "Tag", exact: true }).click();
		await status.getByText("That text overlaps an existing tag", { exact: true }).waitFor();
		expect(await status.getAttribute("role")).toBe("status");
		const overlap = await status.evaluate((element) => {
			element.style.maxWidth = "42px";
			return { width: element.clientWidth, scroll: element.scrollWidth, title: element.getAttribute("title") };
		});
		expect(overlap.scroll).toBeGreaterThan(overlap.width);
		expect(overlap.title).toBe("That text overlaps an existing tag");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
