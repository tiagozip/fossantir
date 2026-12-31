import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("a marker action queued behind a pending membership write is not lost", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-track-queue-"));
	const browser = await chromium.launch();
	const saved: { key: string; member: boolean }[] = [];
	const hold = Promise.withResolvers<void>();
	let membershipWrites = 0;
	try {
		const gaia = resolve(import.meta.dir, "../../web/gotham/gaia.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {Gaia} from ${JSON.stringify(gaia)};createRoot(document.getElementById("root")).render(<Gaia/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
		const js = result.outputs.find((o) => o.path.endsWith(".js"));
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<head><meta charset="utf-8"></head><body><div id="root"></div><script src="/preview.js"></script></body>' });
			if (url.pathname === "/preview.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: await js.text() });
			if (url.pathname.endsWith("/settings")) return route.fulfill({ json: { apps: {}, defaults: { gaiaMode: "globe", workbenchStages: [] } } });
			if (url.pathname.endsWith("/live/sources")) return route.fulfill({ json: { data: [{ id: "fleet", name: "Delivery fleet", kind: "csv", refreshSeconds: 60, builtin: false }] } });
			if (url.pathname.endsWith("/fleet/data")) return route.fulfill({ json: { id: "fleet", kind: "csv", fetchedAt: new Date().toISOString(), features: [1, 2].map((id) => ({ id: String(id), name: `Van ${id}`, source: "fleet", props: {}, geometry: { type: "Point", coordinates: [5 + id, 50] } })) } });
			if (url.pathname.endsWith("/track-membership")) {
				const input = route.request().postDataJSON();
				if (++membershipWrites === 1) await hold.promise;
				saved.push(input);
				return route.fulfill({ json: { trackIds: saved.map((item) => item.key) } });
			}
			if (url.pathname.endsWith("/prefs")) return route.fulfill({ json: { trackIds: saved.map((item) => item.key) } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?mode=globe&side=tracks&source=fleet");
		await page.getByRole("heading", { name: "Van 1", exact: true }).waitFor();
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		await page.evaluate(() => { document.documentElement.classList.add("bp6-dark"); document.body.classList.add("bp6-dark"); });
		const marker = async (index: number) => page.evaluate((position) => {
			const point = document.querySelectorAll(".gx-live-point")[position];
			if (!point) return null;
			const rect = point.getBoundingClientRect();
			return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
		}, index);
		const openMarkerMenu = async (index: number) => {
			const at = await marker(index);
			if (!at) throw new Error(`No marker at ${index}`);
			await page.mouse.move(at.x, at.y);
			await page.mouse.click(at.x, at.y, { button: "right" });
			await page.getByRole("menuitem", { name: "Show in Selection" }).waitFor();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem", undefined, { timeout: 4000 });
		};

		const cards = page.locator(".gx-track-context");
		const vanOne = cards.filter({ has: page.getByRole("heading", { name: "Van 1", exact: true }) });
		await vanOne.getByRole("button", { name: "Add to my objects" }).click();
		await page.waitForFunction(() => {
			const bookmark = document.querySelector<HTMLButtonElement>('.gx-track-context button[aria-label="Add to my objects"]');
			return !!bookmark?.disabled;
		}, undefined, { timeout: 4000 });

		await openMarkerMenu(1);
		await page.getByRole("menuitem", { name: "Add to my objects" }).click();

		hold.resolve();

		await page.waitForFunction(() => document.querySelectorAll('.gx-track-context button[aria-label="Remove from my objects"]').length === 2, undefined, { timeout: 10000 });
		const keys = saved.map((item) => item.key).sort();
		expect(keys).toEqual([JSON.stringify(["fleet", "1"]), JSON.stringify(["fleet", "2"])]);
	} finally {
		hold.resolve();
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240000);
