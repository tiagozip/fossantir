import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps the reader action reachable and full title available for a long document title", async () => {
	const title = `Report-${"unbroken".repeat(100)}`;
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	const fonts = {
		400: "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23",
		600: "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11",
		700: "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885",
	};
	const fontCss = Object.keys(fonts).map((weight) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${weight}.woff2)}`).join("");
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			for (const [weight, hash] of Object.entries(fonts)) {
				if (path === `/fonts/${weight}.woff2`) return new Response(Bun.file(new URL(`../../bundles/frontend/${hash}.woff2`, import.meta.url)), { headers: { "content-type": "font/woff2" } });
			}
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "document", title, body: "Body", source: "Supplier/north", annotations: [] }] });
			if (path === "/gotham/api/v1/subscriptions") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response(`<!doctype html><html class="bp6-dark"><head><style>${fontCss}</style><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>`,  { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const heading = page.locator(".gx-br-objtitle");
		await heading.waitFor();
		expect(await page.evaluate(async () => {
			await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)));
			return [400, 600, 700].every((weight) => document.fonts.check(`${weight} 14px source-sans-pro`));
		})).toBe(true);
		const subscribe = page.getByRole("button", { name: `Subscribe to ${`Watch: ${title}`.slice(0, 200)}`, exact: true });
		await subscribe.waitFor();
		await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('.gx-br-objhead button[aria-label^="Subscribe to Watch:"]')?.disabled);
		expect(await subscribe.evaluate((button) => getComputedStyle(button).color)).toBe("rgb(28, 33, 39)");
		const resultTitle = page.locator(".gx-br-result-title");
		expect(await resultTitle.getAttribute("title")).toBe(title);
		expect(await resultTitle.textContent()).toBe(title);
		const resultBox = await resultTitle.evaluate((node) => ({ client: node.clientWidth, scroll: node.scrollWidth, overflow: getComputedStyle(node).textOverflow }));
		expect(resultBox.scroll).toBeGreaterThan(resultBox.client);
		expect(resultBox.overflow).toBe("ellipsis");
		const actions = page.locator(".gx-br-objhead").getByRole("button", { name: "Actions" });
		const foreground = () => actions.evaluate((button) => {
			const icon = button.querySelector(".bp6-icon");
			if (!icon) throw new Error("Missing Actions caret");
			return [getComputedStyle(button).color, getComputedStyle(icon).color];
		});
		expect(await foreground()).toEqual(["rgb(95, 107, 124)", "rgb(95, 107, 124)"]);
		await actions.hover();
		expect(await foreground()).toEqual(["rgb(95, 107, 124)", "rgb(95, 107, 124)"]);
		await actions.focus();
		expect(await foreground()).toEqual(["rgb(95, 107, 124)", "rgb(95, 107, 124)"]);
		const box = await page.locator(".gx-br-objhead").evaluate((head) => {
			const title = head.querySelector<HTMLElement>(".gx-br-objtitle");
			const action = head.querySelector<HTMLElement>("button");
			if (!title || !action) throw new Error("Missing title or action");
			return { headWidth: head.clientWidth, headScroll: head.scrollWidth, titleRight: title.getBoundingClientRect().right, actionLeft: action.getBoundingClientRect().left, actionRight: action.getBoundingClientRect().right, headRight: head.getBoundingClientRect().right, titleWidth: title.clientWidth, titleScroll: title.scrollWidth };
		});
		expect(box.headScroll).toBeLessThanOrEqual(box.headWidth);
		expect(box.titleScroll).toBeGreaterThan(box.titleWidth);
		expect(box.titleRight).toBeLessThanOrEqual(box.actionLeft);
		expect(box.actionRight).toBeLessThanOrEqual(box.headRight);
		expect(await heading.textContent()).toBe(title);
		expect(await heading.getAttribute("title")).toBe(title);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
