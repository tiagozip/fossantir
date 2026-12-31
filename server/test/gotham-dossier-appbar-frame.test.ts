import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("resets the persistent narrow bar when Dossier surfaces change", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/../../web/gotham/main.tsx`], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const ownCss = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
	const report = { id: "report", title: `Report ${"long title ".repeat(40)}`, objects: [], content: [{ type: "p", spans: [{ text: "Example" }] }] };
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/app.css") return new Response(`${blueprint}\n${ownCss}`, { headers: { "content-type": "text/css; charset=utf-8" } });
		if (path === "/s/pub/data") return Response.json({ version: 1, token: "pub", kind: "dossiers", app: "dossier", param: "dossier", title: "Public report", label: "Public report", publishedAt: "2026-01-01T00:00:00Z", item: { id: "report", title: "Public report", objects: [], content: [{ type: "p", spans: [{ text: "Public example" }] }] }, ontology: { types: [], objects: [] } });
		if (path === "/s/pub") return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" data-public-token="pub"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
		if (path === "/gotham/api/users/me") return Response.json({ id: "u1", username: "admin", displayName: "Admin", initials: "A", isAdmin: true });
		if (path.endsWith("/prefs")) return Response.json({ stars: [] });
		if (path === "/gotham/api/v1/dossiers/report") return Response.json(report);
		if (path.endsWith("/objects/thing/A") || path.endsWith("/objects/thing/B")) return Response.json({ __apiName: "thing", __primaryKey: path.endsWith("/A") ? "A" : "B", name: "Example object" });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 500 } });
		await page.goto(`${server.url}workspace/dossier?dossier=report`);
		await page.locator(".gx-ds-doc").waitFor();
		const bar = page.locator(".gx-bar");
		await bar.evaluate((element) => { (element as HTMLElement & { marker?: string }).marker = "same"; element.scrollLeft = element.scrollWidth; });
		expect(await bar.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
		await page.evaluate(() => { history.pushState(null, "", "/workspace/dossier?dossier=&object=thing/A"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.locator(".gx-ov").waitFor();
		expect(await bar.evaluate((element) => element.scrollLeft)).toBe(0);
		expect(await bar.evaluate((element) => (element as HTMLElement & { marker?: string }).marker)).toBe("same");
		await bar.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
		expect(await bar.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
		await page.evaluate(() => { history.pushState(null, "", "/workspace/dossier?dossier=&object=thing/B"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.waitForFunction(() => (document.querySelector(".gx-bar")?.scrollLeft ?? -1) === 0);
		expect(await bar.evaluate((element) => element.scrollLeft)).toBe(0);
		await page.goBack();
		await page.goBack();
		await page.locator(".gx-ds-doc").waitFor();
		expect(await bar.evaluate((element) => element.scrollLeft)).toBe(0);
		const file = await page.getByRole("navigation", { name: "Menu" }).getByRole("button", { name: "File", exact: true }).boundingBox();
		if (!file) throw new Error("Missing File menu");
		expect(file.x).toBeGreaterThanOrEqual(0);
		await page.setViewportSize({ width: 1165, height: 701 });
		const logoBox = await page.locator(".gx-bar-logo").boundingBox();
		const menusBox = await page.locator(".gx-bar-menus").boundingBox();
		const artifactBox = await page.locator(".gx-bar-artifact").boundingBox();
		if (!logoBox || !menusBox || !artifactBox) throw new Error("Missing desktop bar controls");
		expect(menusBox.x).toBeGreaterThanOrEqual(logoBox.x + logoBox.width - 1);
		expect(artifactBox.x).toBeGreaterThanOrEqual(menusBox.x + menusBox.width - 1);
		const search = page.locator(".gx-bar-search");
		const searchBox = await search.boundingBox();
		const accountBox = await page.locator(".gx-bar-account").boundingBox();
		expect(searchBox?.x).toBeCloseTo(1047, 1);
		expect(searchBox?.width).toBe(112);
		if (!accountBox) throw new Error("Missing account menu");
		expect(accountBox.x + accountBox.width).toBeLessThan(1047);
		expect(await search.locator(".bp6-input-group").evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("0px");
		await page.goto(`${server.url}s/pub`);
		await page.locator(".gx-ds-doc").waitFor();
		const pub = await page.evaluate(() => {
			const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().toJSON();
			return { logo: rect(".gx-bar-logo"), divider: rect(".gx-bar-divider"), artifact: rect(".gx-bar-artifact"), spacer: rect(".gx-bar-spacer"), signin: rect(".gx-bar-signin") };
		});
		if (!pub.logo || !pub.divider || !pub.artifact || !pub.spacer || !pub.signin) throw new Error("Missing public bar controls");
		expect(pub.logo.right).toBeLessThanOrEqual(pub.divider.left + 1);
		expect(pub.divider.right).toBeLessThanOrEqual(pub.artifact.left + 1);
		expect(pub.spacer.width).toBeGreaterThan(0);
		expect(pub.artifact.right).toBeLessThan(pub.signin.left);
		await page.setViewportSize({ width: 320, height: 500 });
		await page.getByRole("heading", { name: "Public report", exact: true }).evaluate((el) => {
			el.textContent = "A very long published dossier title ".repeat(20);
		});
		const compact = await page.locator(".gx-bar-public").evaluate((el) => {
			const title = el.querySelector(".gx-artifact-title");
			const signIn = el.querySelector(".gx-bar-signin");
			if (!title || !signIn) throw new Error("Missing compact public bar controls");
			return { width: el.clientWidth, scroll: el.scrollWidth, titleWidth: title.clientWidth, titleScroll: title.scrollWidth, signInRight: signIn.getBoundingClientRect().right };
		});
		expect(compact.scroll).toBe(compact.width);
		expect(compact.titleScroll).toBeGreaterThan(compact.titleWidth);
		expect(compact.signInRight).toBeLessThanOrEqual(320);
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
