import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("pending pass computation, pending custom source add, and reset filters preserve names, busy states, and focus", async () => {
	const built = await Bun.build({
		entrypoints: [join(root, "web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		minify: true,
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
		plugins: [{
			name: "state-only-globe",
			setup(build) {
				build.onLoad({ filter: /\/sat-globe\.ts$/ }, () => ({
					loader: "js",
					contents: 'export const ecef=()=>[0,0,0];export const createGlobe=()=>({camera:{lat:20,lon:-30,dist:3},loadTexture(){},render(){},setSatellites(){},setState(){},setColors(){},setLine(){},setSurface(){},dispose(){}});',
				}));
			},
		}],
	});
	expect(built.success).toBe(true);
	const js = await built.outputs.find((o) => o.path.endsWith(".js"))?.text();
	const css = await built.outputs.find((o) => o.path.endsWith(".css"))?.text();
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	let releaseSource = () => {};
	const holdSource = new Promise<void>((resolve) => {
		releaseSource = resolve;
	});
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${css}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/satellites") return Response.json({ count: 1, refreshedAt: null, satellites: [{ id: 39084, name: "LANDSAT 8", type: "Earth imaging", country: "United States", orbit: "SSO", sensor: "MSI", launched: 2013, perigee: 700, apogee: 710, period: 99, e: [] }] });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", apps: {}, defaults: {} });
			if (path === "/gotham/api/v1/sources" && request.method === "POST") {
				await holdSource;
				return Response.json({ id: "coast", createdAt: "2026-11-30T10:00:00Z", updatedAt: "2026-11-30T10:00:00Z" });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.addInitScript(() => {
			window.Worker = class {
				postMessage() {}
				terminate() {}
			} as unknown as typeof Worker;
		});
		await page.goto(`${server.url}workspace/satellites`);
		const capabilities = page.locator('aside[aria-label="Sensor capabilities"]');
		await capabilities.getByText("1 Total Satellites").waitFor();
		await capabilities.locator(".gx-sat-row").filter({ hasText: "MSI" }).click();
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).first().click();
		const paramsDialog = page.getByRole("dialog", { name: "Simulation parameters" });
		await paramsDialog.waitFor();
		const reset = paramsDialog.getByRole("button", { name: "Reset filters" });
		expect(await reset.isDisabled()).toBe(false);
		await reset.focus();
		await reset.press("Enter");
		expect(await reset.isDisabled()).toBe(true);
		const save = paramsDialog.getByRole("button", { name: "Save as file" });
		expect(await save.evaluate((element) => document.activeElement === element)).toBe(true);
		await paramsDialog.getByRole("button", { name: "Close" }).click();
		await paramsDialog.waitFor({ state: "hidden" });

		await page.getByRole("button", { name: "Pass planner", exact: true }).click();
		const planner = page.locator('aside[aria-label="Pass planner"]');
		await planner.getByRole("spinbutton", { name: "Latitude", exact: true }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude", exact: true }).fill("9");
		const find = planner.getByRole("button", { name: "Find imaging passes" });
		await find.click();
		await planner.locator(".bp6-spinner").waitFor();
		expect(await planner.getByRole("button", { name: "Find imaging passes" }).count()).toBe(1);
		expect(await find.isDisabled()).toBe(true);
		expect(await planner.getByRole("status").textContent()).toBe("Calculating collection windows…");

		await page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("menuitem", { name: "Add a custom source…" }).click();
		const sourceDialog = page.getByRole("dialog", { name: "Add a live source" });
		await sourceDialog.waitFor();
		await sourceDialog.getByRole("textbox", { name: "URL", exact: true }).fill("https://example.test/coast.geojson");
		await sourceDialog.getByRole("button", { name: "Add source", exact: true }).click();
		await sourceDialog.locator(".bp6-spinner").waitFor();
		expect(await sourceDialog.getByRole("button", { name: "Add source", exact: true }).count()).toBe(1);
		expect(await sourceDialog.locator(".bp6-dialog-body").getAttribute("aria-busy")).toBe("true");
		expect(await sourceDialog.getByRole("status").textContent()).toBe("Adding the source…");
		releaseSource();
		await sourceDialog.waitFor({ state: "detached" });
	} finally {
		releaseSource();
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("active rail panel and timeline collection windows remain distinct in forced colors", async () => {
	const css = await Bun.file(join(root, "web/gotham/satellites.css")).text();
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: () =>
			new Response(
				`<!doctype html><html class="bp6-dark"><head><style>${blueprint}\n${css}</style></head><body class="bp6-dark"><nav class="gx-sat-rail"><button class="bp6-button gx-sat-rail-btn gx-active" aria-pressed="true">Filter</button><button class="bp6-button gx-sat-rail-btn" aria-pressed="false">Passes</button></nav><div class="gx-sat-tl-ruler"><button class="gx-sat-tl-pass gx-on" aria-pressed="true" style="left:10%;width:10%"></button><button class="gx-sat-tl-pass" aria-pressed="false" style="left:30%;width:10%"></button></div></body></html>`,
				{ headers: { "content-type": "text/html" } },
			),
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.emulateMedia({ forcedColors: "active" });
		await page.goto(server.url.href);
		const railStyles = await page.locator(".gx-sat-rail .gx-sat-rail-btn").evaluateAll((buttons) =>
			buttons.map((button) => {
				const style = getComputedStyle(button);
				return { border: style.borderTopStyle, width: style.borderTopWidth };
			}),
		);
		expect(railStyles[0]).toEqual({ border: "solid", width: "2px" });
		expect(railStyles[1]?.border).toBe("none");
		const barStyles = await page.locator(".gx-sat-tl-pass").evaluateAll((bars) =>
			bars.map((bar) => {
				const style = getComputedStyle(bar);
				return { border: style.borderTopStyle, width: style.borderTopWidth, opacity: style.opacity };
			}),
		);
		expect(barStyles[0]).toEqual({ border: "solid", width: "2px", opacity: "1" });
		expect(barStyles[1]).toEqual({ border: "solid", width: "1px", opacity: "1" });
		await page.emulateMedia({ forcedColors: "none" });
		expect(await page.locator(".gx-sat-tl-pass").nth(1).evaluate((bar) => getComputedStyle(bar).opacity)).toBe("0.75");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
