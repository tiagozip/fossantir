import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("the map marker menu adds a live track to my objects, assigns a task and toggles follow", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-track-keys-"));
	const browser = await chromium.launch();
	const saved: { key: string; member: boolean }[] = [];
	const initialPrefs = Promise.withResolvers<void>();
	let prefsReads = 0;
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
			if (url.pathname.endsWith("/fleet/data")) return route.fulfill({ json: { id: "fleet", kind: "csv", fetchedAt: new Date().toISOString(), features: [1, 2].map((id) => ({ id: String(id), name: id === 1 ? `Van ${id} ${"Long route name ".repeat(12)}` : `Van ${id}`, source: "fleet", props: {}, geometry: { type: "Point", coordinates: [5 + id, 50] } })) } });
			if (url.pathname.endsWith("/track-membership")) { const input = route.request().postDataJSON(); saved.push(input); return route.fulfill({ json: { trackIds: [input.key] } }); }
			if (url.pathname.endsWith("/prefs")) {
				if (++prefsReads === 1) await initialPrefs.promise;
				return route.fulfill({ json: { trackIds: saved.map((item) => item.key) } });
			}
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?mode=globe&side=tracks&source=fleet");
		await page.getByRole("heading", { name: /^Van 1/ }).waitFor();
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		await page.evaluate(() => { document.documentElement.classList.add("bp6-dark"); document.body.classList.add("bp6-dark"); });
		const canvas = page.locator(".gx-map-area canvas").first();
		await canvas.waitFor();
		const box = await page.evaluate(() => {
			const map = document.querySelector(".gx-map-area canvas");
			if (!map) return null;
			const rect = map.getBoundingClientRect();
			return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
		});
		if (!box) throw new Error("No map canvas");
		const marker = async () => page.evaluate(() => { const point = document.querySelector(".gx-live-point"); if (!point) return null; const a = point.getBoundingClientRect(); return { x: a.x + a.width / 2, y: a.y + a.height / 2 }; });
		const openMarkerMenu = async () => {
			await page.waitForFunction(() => new Promise<boolean>((done) => {
				const read = () => { const point = document.querySelector(".gx-live-point")?.getBoundingClientRect(); return point ? `${point.x},${point.y}` : ""; };
				const first = read();
				requestAnimationFrame(() => requestAnimationFrame(() => done(!!first && first === read())));
			}), undefined, { timeout: 10000 });
			const at = await marker();
			if (!at) throw new Error("No live marker rendered");
			await page.mouse.move(at.x, at.y);
			await page.mouse.click(at.x, at.y, { button: "right" });
			await page.getByRole("menuitem", { name: "Show in Selection" }).waitFor();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem", undefined, { timeout: 4000 });
		};

		const add = page.getByRole("button", { name: "Add to my objects" }).first();
		await openMarkerMenu();
		await page.getByRole("menuitem", { name: "Add to my objects" }).click();
		expect(await add.isDisabled()).toBe(true);
		await page.getByRole("button", { name: "Close live tracks" }).click();
		await page.getByRole("heading", { name: /^Van 1/ }).waitFor({ state: "detached" });
		initialPrefs.resolve();
		await page.getByRole("button", { name: "Live tracks", exact: true }).click();
		await page.waitForFunction(() => {
			const bookmark = document.querySelector<HTMLButtonElement>('.gx-track-context button[aria-label$="my objects"]');
			return bookmark && !bookmark.disabled;
		});
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(saved).toEqual([]);

		await openMarkerMenu();
		await page.getByRole("menuitem", { name: "Add to my objects" }).click();
		await page.getByText("Added to my objects.").waitFor();
		expect(saved).toEqual([{ key: JSON.stringify(["fleet", "1"]), member: true }]);
		await page.getByRole("button", { name: "Remove from my objects" }).first().waitFor();

		await openMarkerMenu();
		await page.getByRole("menuitem", { name: "Add to my objects" }).click();
		await page.getByText("Already in my objects.").waitFor();
		expect(saved.length).toBe(1);

		await openMarkerMenu();
		await page.getByRole("menuitem", { name: "Assign task" }).click();
		const dialog = page.getByRole("dialog", { name: "Assign task" });
		await dialog.waitFor();
		expect(await dialog.getByText(/^Van 1/).count()).toBe(1);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });

		await openMarkerMenu();
		await page.getByRole("menuitem", { name: "Show trail" }).click();
		await page.getByRole("button", { name: "More actions for Van 1" }).press("Enter");
		await page.getByRole("menuitem", { name: "Hide trail" }).waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Hide trail" }).waitFor({ state: "detached" });

		await openMarkerMenu();
		await page.getByRole("menuitem", { name: "Follow on map" }).click();
		await page.getByRole("button", { name: "Stop following", exact: true }).waitFor();
		await openMarkerMenu();
		expect(await page.getByRole("menuitem", { name: "Stop following" }).count()).toBe(1);
		await page.getByRole("menuitem", { name: "Stop following" }).click();
		const followedCard = page.locator(".gx-track-context").filter({ has: page.getByRole("heading", { name: /^Van 1/ }) });
		const follow = followedCard.getByRole("button", { name: "Follow on map", exact: true });
		await follow.click();
		const stop = followedCard.getByRole("button", { name: "Stop following", exact: true });
		await stop.waitFor();
		await openMarkerMenu();
		await page.getByRole("menuitem", { name: "Center map here", exact: true }).click();
		expect(await stop.count()).toBe(0);
		expect(await follow.getAttribute("aria-pressed")).toBe("false");
	} finally {
		initialPrefs.resolve();
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240000);
