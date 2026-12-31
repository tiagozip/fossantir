import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("the Selection pane offers the live track actions and its pan and zoom buttons release follow", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-track-selection-"));
	const browser = await chromium.launch();
	const saved: { key: string; member: boolean }[] = [];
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
			if (url.pathname.endsWith("/fleet/data")) return route.fulfill({ json: { id: "fleet", kind: "csv", fetchedAt: new Date().toISOString(), features: [{ id: "van-7", name: "Van 7", source: "fleet", props: { type: "Delivery van", district: "North" }, geometry: { type: "Point", coordinates: [6, 50] } }] } });
			if (url.pathname.endsWith("/track-membership")) {
				const input = route.request().postDataJSON();
				saved.push(input);
				return route.fulfill({ json: { trackIds: saved.filter((item) => item.member).map((item) => item.key) } });
			}
			if (url.pathname.endsWith("/prefs")) return route.fulfill({ json: { trackIds: saved.filter((item) => item.member).map((item) => item.key) } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?mode=globe&side=tracks&source=fleet");
		await page.getByRole("heading", { name: "Van 7", exact: true }).waitFor();
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		await page.evaluate(() => { document.documentElement.classList.add("bp6-dark"); document.body.classList.add("bp6-dark"); });

		await page.getByRole("button", { name: "More actions for Van 7" }).click();
		await page.getByRole("menuitem", { name: "Show in Selection" }).click();
		const selection = page.locator("aside.gx-sel");
		await selection.getByText("Van 7").first().waitFor();
		const actions = selection.getByRole("button", { name: /Actions/ });
		await actions.click();
		await page.getByRole("menuitem", { name: "Follow on map" }).waitFor();
		expect(await page.getByRole("menuitem", { name: "Add to my objects" }).count()).toBe(1);
		expect(await page.getByRole("menuitem", { name: "Show trail" }).count()).toBe(1);
		expect(await page.getByRole("menuitem", { name: "Assign task" }).count()).toBe(1);

		await page.getByRole("menuitem", { name: "Follow on map" }).click();
		const card = page.locator(".gx-track-context").filter({ has: page.getByRole("heading", { name: "Van 7", exact: true }) });
		await card.getByRole("button", { name: "Stop following", exact: true }).waitFor();
		await actions.click();
		await page.getByRole("menuitem", { name: "Stop following" }).waitFor();
		expect(await page.getByRole("menuitem", { name: "Stop following" }).count()).toBe(1);
		await page.keyboard.press("Escape");

		await selection.getByRole("button", { name: "Pan to selection" }).click();
		await card.getByRole("button", { name: "Follow on map", exact: true }).waitFor();
		await card.getByRole("button", { name: "Follow on map", exact: true }).click();
		await card.getByRole("button", { name: "Stop following", exact: true }).waitFor();
		await selection.getByRole("button", { name: "Zoom to selection" }).click();
		await card.getByRole("button", { name: "Follow on map", exact: true }).waitFor();
		await card.getByRole("button", { name: "Follow on map", exact: true }).click();
		await card.getByRole("button", { name: "Stop following", exact: true }).waitFor();
		await actions.click();
		await page.getByRole("menuitem", { name: "Center on map" }).click();
		await card.getByRole("button", { name: "Follow on map", exact: true }).waitFor();

		await actions.click();
		await page.getByRole("menuitem", { name: "Add to my objects" }).click();
		await page.getByText("Added to my objects.").waitFor();
		expect(saved).toEqual([{ key: JSON.stringify(["fleet", "van-7"]), member: true }]);

		await actions.click();
		await page.getByRole("menuitem", { name: "Show trail" }).click();
		await actions.click();
		await page.getByRole("menuitem", { name: "Hide trail" }).waitFor();
		expect(await page.getByRole("menuitem", { name: "Hide trail" }).count()).toBe(1);
		await page.keyboard.press("Escape");

		await actions.click();
		await page.getByRole("menuitem", { name: "Assign task" }).click();
		const dialog = page.getByRole("dialog", { name: "Assign task" });
		await dialog.waitFor();
		expect(await dialog.getByText("Van 7").count()).toBe(1);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240000);
