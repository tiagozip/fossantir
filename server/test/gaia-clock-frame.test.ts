import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";

test("Gaia globe reserves clock space without covering map controls", async () => {
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
		const css = await Bun.file(join(root, "web/gotham/gotham.css")).text();
		const frame = await Bun.file(join(root, "web/gotham/gaia-frame.css")).text();
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>*{box-sizing:border-box}body{margin:0}.fixture{height:calc(100dvh - 32px)}</style><style>${css}\n${frame}</style><header class="gx-bar"></header><main class="fixture"><div class="gx-gaia"><div class="gx-gaia-body"><nav class="gx-side-rail"></nav><section class="gx-map-area"><div class="gx-map"><button class="gx-collapse">Collapse</button><div class="gx-tool-col">${Array.from({ length: 7 }, (_, i) => `<button class="gx-tool">Tool ${i}</button>`).join("")}</div><div class="gx-map-controls">${Array.from({ length: 3 }, (_, i) => `<div class="gx-control-group"><button class="gx-tool">Control ${i}a</button><button class="gx-tool">Control ${i}b</button></div>`).join("")}</div></div><div class="gx-clock"><div class="gx-clock-row"><button>Step back</button><span class="gx-clock-time">DEC 01 2026 12:30:00Z</span><button>Play</button><button>Go live</button></div><div class="gx-clock-ruler"></div></div></section></div><footer class="gx-status"></footer></div></main></body></html>`);
		for (const [width, height] of [[1920, 1080], [1280, 480], [320, 480], [1280, 371], [640, 371], [1280, 370], [640, 370], [1280, 320], [640, 320], [320, 320], [1280, 281], [320, 281], [1280, 280], [320, 280], [1280, 240], [320, 240]]) {
			await page.setViewportSize({ width, height });
			if (height >= 480 && width > 640) await page.locator(".gx-gaia-body").evaluate((element: HTMLElement) => {
				const pane = document.createElement("aside");
				pane.className = "gx-sel";
				pane.innerHTML = '<header class="gx-sel-head">Selection</header><div class="gx-sel-scroll">Object properties</div>';
				element.append(pane);
			});
			const map = await page.locator(".gx-map").boundingBox();
			const clock = await page.locator(".gx-clock").boundingBox();
			const tools = await page.locator(".gx-tool-col").boundingBox();
			const controls = await page.locator(".gx-map-controls").boundingBox();
			expect((map?.y ?? 0) + (map?.height ?? 0)).toBe(clock?.y);
			expect(clock?.height).toBe(96);
			expect(tools?.y).toBeGreaterThanOrEqual(32);
			expect((tools?.y ?? 0) + (tools?.height ?? 0)).toBeLessThanOrEqual(clock?.y ?? 0);
			expect((controls?.y ?? 0) + (controls?.height ?? 0)).toBeLessThanOrEqual(clock?.y ?? 0);
			if (height >= 480 && width > 640) {
				const selection = await page.locator(".gx-sel").boundingBox();
				expect((selection?.y ?? 0) + (selection?.height ?? 0)).toBeLessThanOrEqual(controls?.y ?? 0);
			}
			const collapse = page.getByRole("button", { name: "Collapse", exact: true });
			const handle = await collapse.boundingBox();
			if (!handle || !tools || !controls) throw new Error("Missing map controls");
			for (const group of [tools, controls]) {
				expect(handle.x >= group.x + group.width || handle.x + handle.width <= group.x || handle.y >= group.y + group.height || handle.y + handle.height <= group.y).toBe(true);
			}
			await collapse.click({ trial: true, timeout: 5000 });
			await page.getByRole("button", { name: "Tool 0", exact: true }).click({ trial: true, timeout: 5000 });
			await page.getByRole("button", { name: "Tool 6", exact: true }).click({ trial: true, timeout: 5000 });
			await page.getByRole("button", { name: "Control 0a", exact: true }).click({ trial: true, timeout: 5000 });
			await page.getByRole("button", { name: "Control 2b", exact: true }).click({ trial: true, timeout: 5000 });
			await page.getByRole("button", { name: "Go live", exact: true }).click({ trial: true, timeout: 5000 });
			await page.locator(".gx-sel").evaluateAll((elements) => {
				elements.forEach((element) => {
					element.remove();
				});
			});
		}
	} finally {
		await browser.close();
	}
});
