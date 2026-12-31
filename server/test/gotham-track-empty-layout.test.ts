import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("narrow track empty state keeps its recovery action readable", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-empty-layout-"));
	const browser = await chromium.launch();
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-states.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TrackPanelState} from ${JSON.stringify(component)};createRoot(document.getElementById("root")).render(<TrackPanelState onAddLayer={()=>{document.body.dataset.added="true"}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		const js = await result.outputs.find((output) => output.path.endsWith(".js"))?.text();
		const own = await result.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "";
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const core = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		const page = await browser.newPage({ viewport: { width: 240, height: 420 } });
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><body class="bp6-dark"><style>${core}${own}</style><main style="width:120px"><div id="root"></div></main><script src="/preview.js"></script></body></html>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript", body: js }));
		await page.goto("http://localhost/preview");
		const button = page.getByRole("button", { name: "Add live layer" });
		const metrics = await button.evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			const container = element.closest("main")?.getBoundingClientRect();
			return { width: bounds.width, height: bounds.height, left: bounds.left, right: bounds.right, containerRight: container?.right ?? 0 };
		});
		expect(metrics.width).toBeGreaterThanOrEqual(90);
		expect(metrics.height).toBeLessThanOrEqual(40);
		expect(metrics.left).toBeGreaterThanOrEqual(0);
		expect(metrics.right).toBeLessThanOrEqual(metrics.containerRight);
		await button.click();
		expect(await page.locator("body").getAttribute("data-added")).toBe("true");
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
