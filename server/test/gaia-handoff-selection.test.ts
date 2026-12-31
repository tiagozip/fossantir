import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("the map Selection pane follows a cross-tab handoff after a drop", async () => {
	const build = await Bun.build({
		entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
		plugins: [{ name: "omit-basemap", setup(builder) {
			builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "canvas", namespace: "fixture" }));
			builder.onLoad({ filter: /^canvas$/, namespace: "fixture" }, () => ({ contents: "export const MapView = () => null;", loader: "js" }));
		} }],
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing browser bundle");
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext();
		await context.route("**/*", route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp" || path === "/sender") return route.fulfill({ contentType: "text/html", body: `<!doctype html><div id="root"></div>${path === "/sender" ? "" : '<a href="/workspace/dossier?object=places/Paris" style="position:fixed;top:8px;right:8px;z-index:10">Paris object link</a><style>.gx-map-area{min-height:160px}</style><script src="/app.js"></script>'}` });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path === "/gotham/api/v1/maps" && route.request().method() === "POST") return route.fulfill({ status: 500, json: { error: "unexpected save" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: ["Place", "Park"].map(name => ({ apiName: `${name.toLowerCase()}s`, displayName: name, properties: { geometry: { dataType: { type: "geopoint" } } } })) } });
			if (/\/objects\/(places|parks)\//.test(path)) {
				const [type, key] = path.split("/").slice(-2);
				return route.fulfill({ json: { __apiName: type, __primaryKey: key, __title: key, geometry: { type: "Point", coordinates: [4, 52] } } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		const page = await context.newPage();
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.getByText("Annotations (0)", { exact: true }).waitFor();
		let saves = 0;
		page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/gotham/api/v1/maps") saves++; });
		expect(await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, isComposing: true, cancelable: true, bubbles: true })))).toBe(true);
		expect(await page.evaluate(() => {
			const cancelled = !document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", isComposing: true, cancelable: true, bubbles: true }));
			return { cancelled, focused: document.activeElement?.getAttribute("aria-label") ?? "" };
		})).toEqual({ cancelled: false, focused: "" });
		expect(saves).toBe(0);
		await page.getByRole("link", { name: "Paris object link" }).dragTo(page.locator(".gx-map-area"));
		const selection = page.getByRole("complementary", { name: "Selection", exact: true });
		await selection.locator(".gx-sel-title").filter({ hasText: /^Paris$/ }).waitFor();
		const sender = await context.newPage();
		await sender.goto("http://localhost/sender");
		await sender.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "places", pk: "Lyon" }])));
		await selection.locator(".gx-sel-title").filter({ hasText: /^Lyon$/ }).waitFor();
		expect(await sender.evaluate(() => localStorage.getItem("gotham.workspace"))).toBeNull();
		await page.clock.install({ time: new Date("2026-01-10T00:00:00Z") });
		await page.clock.pauseAt(new Date("2026-01-11T00:00:00Z"));
		await page.evaluate(() => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", ["parks/Central", "places/Paris", "places/Lyon"].map(ref => `${location.origin}/workspace/dossier?object=${ref}`).join("\r\n"));
			document.querySelector(".gx-map-area")?.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
		});
		await page.getByText("2 objects are already on the map.").waitFor();
		await selection.locator(".gx-sel-title").filter({ hasText: /^Central$/ }).waitFor();
		const placeLayer = page.locator(".gx-tree-row").filter({ has: page.getByRole("button", { name: /^(Expand|Collapse) Place$/ }) });
		expect(await placeLayer.evaluate(row => row.classList.contains("gx-current"))).toBe(true);
		await placeLayer.getByRole("button", { name: "Expand Place", exact: true }).click();
		const highlighted = placeLayer.locator("..").locator(".gx-tree-child.gx-current .gx-tree-label");
		expect(await highlighted.allTextContents()).toEqual(["Lyon"]);
		await page.clock.runFor(4001);
		await page.getByRole("button", { name: "Include duplicates", exact: true }).waitFor();
		expect(await highlighted.allTextContents()).toEqual(["Lyon"]);
		await page.getByRole("button", { name: "Exclude duplicates", exact: true }).click();
		expect(await highlighted.allTextContents()).toEqual([]);
		expect(await selection.locator(".gx-sel-title").innerText()).toBe("Central");
	} finally {
		await browser.close();
	}
}, 240_000);
