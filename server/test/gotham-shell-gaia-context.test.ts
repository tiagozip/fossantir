import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Gaia workspace, camera tilt and photo mesh controls have independent state", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!build.success) throw new Error(build.logs.map((log) => log.message).join("\n"));
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing Gotham bundle");
	const dependencies = await Promise.all(["@blueprintjs/core/lib/css/blueprint.css", "@blueprintjs/select/lib/css/blueprint-select.css", "maplibre-gl/dist/maplibre-gl.css"].map((path) => Bun.file(join(root, "node_modules", path)).text()));
	const worker = await Bun.file(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs")).text();
	const fontNames = ["63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23", "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11", "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"];
	const fonts = await Promise.all(fontNames.map((name) => Bun.file(join(root, "bundles/frontend", `${name}.woff2`)).exists()));
	const fontCss = fonts.every(Boolean) ? fontNames.map((name, i) => `@font-face{font-family:source-sans-pro;font-weight:${[400, 600, 700][i]};src:url(/fonts/${name}.woff2)}`).join("\n") : "";
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1203, height: 616 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== "http://localhost") return route.abort();
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css; charset=utf-8", body: [fontCss, ...dependencies, css].join("\n") });
			if (url.pathname.startsWith("/fonts/") && fontNames.some((name) => url.pathname === `/fonts/${name}.woff2`)) return route.fulfill({ contentType: "font/woff2", body: Buffer.from(await Bun.file(join(root, "bundles/frontend", url.pathname.slice(7))).arrayBuffer()) });
			if (url.pathname === "/gotham/assets/maplibre-worker.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: worker });
			if (url.pathname === "/gotham/assets/earth-worker.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: "" });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: {}, defaults: { gaiaMode: "2d", gaiaBasemap: "imagery" } } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp", { waitUntil: "domcontentloaded" });
		const tilt = page.getByRole("button", { name: "Tilt the map" });
		const flatten = page.getByRole("button", { name: "Flatten the map" });
		const showMesh = page.getByRole("button", { name: "Show photo 3D" });
		const hideMesh = page.getByRole("button", { name: "Hide photo 3D" });
		const backToMap = page.getByRole("button", { name: "Back to map workspace" });
		const menu = page.getByRole("button", { name: "Map", exact: true });
		await page.getByRole("button", { name: "Account", exact: true }).waitFor().catch((error) => {
			throw new Error(`Shell did not mount: ${errors.join("; ")}`, { cause: error });
		});
		await tilt.waitFor();
		if (fontCss) await page.evaluate(() => Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`))));
		expect((await page.locator(".gx-bar-menus .gx-bar-menu").allInnerTexts()).filter(Boolean)).toEqual(["File", "Edit", "View", "Insert", "Map", "Tools", "Help"]);
		expect(await page.locator(".gx-bar").innerText()).not.toContain("3D Map");
		expect(await page.locator(".gx-bar").innerText()).not.toContain("Default");
		await tilt.press("Space");
		expect(await flatten.getAttribute("aria-pressed")).toBe("true");
		expect(await backToMap.count()).toBe(0);
		expect(await hideMesh.getAttribute("aria-pressed")).toBe("true");
		await hideMesh.click();
		expect(await showMesh.getAttribute("aria-pressed")).toBe("false");
		expect(await flatten.getAttribute("aria-pressed")).toBe("true");
		await menu.click();
		await page.getByRole("menuitem", { name: "Switch between 2D and 3D" }).click();
		await backToMap.waitFor();
		expect(await flatten.getAttribute("aria-pressed")).toBe("true");
		await flatten.click();
		expect(await tilt.getAttribute("aria-pressed")).toBe("false");
		expect(await backToMap.isVisible()).toBe(true);
		await backToMap.click();
		await backToMap.waitFor({ state: "detached" });
		await tilt.click();
		await page.reload({ waitUntil: "domcontentloaded" });
		await tilt.waitFor();
		expect(await tilt.getAttribute("aria-pressed")).toBe("false");
		expect(await showMesh.getAttribute("aria-pressed")).toBe("false");
		expect(await page.evaluate(() => localStorage.getItem("gotham.earth3d"))).toBe("off");
		await page.goto("http://localhost/workspace/gaiaHomeApp?mode=globe", { waitUntil: "domcontentloaded" });
		await backToMap.waitFor();
		expect(await tilt.getAttribute("aria-pressed")).toBe("false");
		expect(await showMesh.getAttribute("aria-pressed")).toBe("false");
	} finally {
		await browser.close();
	}
});
