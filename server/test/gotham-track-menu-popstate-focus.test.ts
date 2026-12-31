import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const scratch = mkdtempSync(join(tmpdir(), "track-menu-popstate-focus-"));
const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-menu.tsx");
await Bun.write(
	join(scratch, "preview.tsx"),
	`import {MenuItem} from "@blueprintjs/core";import {createRoot} from "react-dom/client";import {TrackActionMenu,TrackMenuButton} from ${JSON.stringify(component)};createRoot(document.getElementById("root")).render(<><button>Before</button><TrackMenuButton name="Van 1" menu={<TrackActionMenu><MenuItem text="Follow on map" /></TrackActionMenu>}/><button>After</button></>);`,
);
symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
const built = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
const css = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
rmSync(scratch, { recursive: true, force: true });
if (!built.success || !js) throw new Error(built.logs.join("\n"));

test("browser history dismissal returns focus to the More actions trigger", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost/preview", (route) =>
			route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><style>${css}</style><body class="bp6-dark"><div id="root"></div><script>${js}</script></body></html>` }),
		);
		await page.goto("http://localhost/preview");
		const trigger = page.getByRole("button", { name: "More actions for Van 1" });
		await trigger.click();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")));
		await page.locator('.bp6-popover [role="menu"]').waitFor({ state: "detached" });
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);
