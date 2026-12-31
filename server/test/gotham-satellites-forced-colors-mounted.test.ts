import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";

const root = join(import.meta.dir, "../..");
const shell = '<html class="bp6-dark"><head><link rel="stylesheet" href="/core.css"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>';
const satellites = [
	{ id: 39084, name: "Coastal observer", type: "Coastal survey", country: "Civilian", launched: 2013, orbit: "SSO", perigee: 700, apogee: 710, period: 99, sensor: "MSI", resolution: 30, operator: "Civilian", e: ["2026-11-20T00:00:00Z", 14.57, 0.0005, 98, 40, 90, 10, 0.0001, 0, 0] },
	{ id: 43013, name: "Weather monitor", type: "Weather", country: "Civilian", launched: 2024, orbit: "SSO", perigee: 820, apogee: 830, period: 101, operator: "Civilian", e: ["2026-11-20T00:00:00Z", 14.2, 0.0004, 98, 20, 80, 15, 0.0001, 0, 0] },
];
const worker = 'self.onmessage=(event)=>{const msg=event.data;if(msg.type==="load")postMessage({type:"loaded",count:msg.sats.length});if(msg.type==="passes"){const now=Date.now();postMessage({type:"passes",req:msg.req,passes:[{id:39084,start:now+600000,end:now+900000,peak:now+750000,elevation:62,distance:310}],total:1});}};';
let assets: Awaited<ReturnType<typeof Bun.build>>;
let browser: Browser;

beforeAll(async () => {
	assets = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!assets.success) throw new Error(assets.logs.map((entry) => entry.message).join("\n"));
	browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
}, 240_000);

afterAll(async () => browser?.close());

const openApp = async () => {
	const context = await browser.newContext({ forcedColors: "active", viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	await context.route("**/*", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/satellites") return route.fulfill({ contentType: "text/html", body: shell });
		if (path === "/core.css") return route.fulfill({ path: join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		if (path === "/gotham/assets/satellites-worker.js") return route.fulfill({ contentType: "text/javascript", body: worker });
		if (path === "/gotham/api/satellites") return route.fulfill({ json: { count: satellites.length, refreshedAt: null, satellites } });
		if (path === "/gotham/api/live/sources") return route.fulfill({ json: { data: [] } });
		const asset = assets.outputs.find((output) => output.path.endsWith(path.replace("app.", "main.")));
		if (asset) return route.fulfill({ contentType: asset.type, body: await asset.text() });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://localhost/workspace/satellites", { waitUntil: "domcontentloaded" });
	return page;
};

test("empty facet counts do not paint a nonempty histogram", async () => {
	const page = await openApp();
	try {
		await page.emulateMedia({ forcedColors: "none" });
		await page.locator(".gx-sat-row").filter({ hasText: "Coastal survey" }).click();
		await page.locator(".bp6-slider-handle").first().press("ArrowRight");
		const empty = page.locator(".gx-sat-row").filter({ hasText: "Coastal survey" });
		await empty.waitFor();
		const bar = empty.locator(".gx-sat-bar");
		const fillWidth = () => bar.evaluate((element) => element.querySelector("span")?.getBoundingClientRect().width ?? 0);
		expect(await empty.locator(".gx-sat-count").textContent()).toBe("0");
		expect(await fillWidth()).toBe(0);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			expect(await fillWidth()).toBe(0);
		}
	} finally {
		await page.context().close();
	}
});

test("source color selection is distinct from unselected choices in forced colors", async () => {
	const page = await openApp();
	try {
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		await page.getByRole("complementary", { name: "Layers" }).getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("menuitem", { name: "Custom source…" }).click();
		const dialog = page.getByRole("dialog", { name: "Add a live source" });
		const selected = dialog.getByRole("button", { name: "#4C90F0" });
		const other = dialog.getByRole("button", { name: "#32A467" });
		await selected.waitFor();
		const paint = (element: Element) => {
			const style = getComputedStyle(element);
			return { border: style.borderTop, background: style.backgroundColor, outline: style.outline, shadow: style.boxShadow, selectedMarker: getComputedStyle(element.querySelector(".gx-swatch") as Element).outline };
		};
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			await dialog.getByRole("textbox", { name: "Name" }).focus();
			await page.mouse.move(0, 0);
			const active = await selected.evaluate(paint);
			const inactive = await other.evaluate(paint);
			expect(active.selectedMarker).toContain("solid 2px");
			expect(inactive.selectedMarker).toContain("none 0px");
			expect(active).not.toEqual(inactive);
			await other.click();
			expect((await other.evaluate(paint)).selectedMarker).toContain("solid 2px");
			expect((await selected.evaluate(paint)).selectedMarker).toContain("none 0px");
			await selected.click();
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect((await selected.evaluate(paint)).selectedMarker).toContain("none 0px");
	} finally {
		await page.context().close();
	}
});

test("source color choices retain their actual colors in both forced palettes", async () => {
	const page = await openApp();
	try {
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		await page.getByRole("complementary", { name: "Layers" }).getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("menuitem", { name: "Custom source…" }).click();
		const dialog = page.getByRole("dialog", { name: "Add a live source" });
		await dialog.waitFor();
		const colors = () => dialog.locator(".gx-swatch").evaluateAll((elements) => elements.map((element) => ({ color: getComputedStyle(element).backgroundColor, intended: (element as HTMLElement).style.backgroundColor, border: getComputedStyle(element).borderTopStyle })));
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const actual = await colors();
			expect(actual).toHaveLength(8);
			for (const color of actual) {
				expect(color.color).toBe(color.intended);
				expect(color.border).toBe("solid");
			}
		}
		await page.emulateMedia({ forcedColors: "none" });
		for (const color of await colors()) {
			expect(color.color).toBe(color.intended);
			expect(color.border).toBe("none");
		}
	} finally {
		await page.context().close();
	}
});

test("unknown satellite type uses the same fallback color in its facet and details", async () => {
	const page = await openApp();
	try {
		await page.emulateMedia({ forcedColors: "none" });
		const row = page.locator(".gx-sat-row").filter({ hasText: "Coastal survey" });
		const swatch = row.locator("i");
		await swatch.waitFor();
		const color = await swatch.evaluate((element) => getComputedStyle(element).backgroundColor);
		expect(color).toBe("rgb(143, 153, 168)");
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.getByRole("complementary", { name: "Pass planner" });
		await planner.getByRole("spinbutton", { name: "Latitude", exact: true }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude", exact: true }).fill("9");
		await planner.getByRole("button", { name: "Find imaging passes" }).click();
		await planner.locator(".gx-sat-pass").click();
		const icon = page.locator(".gx-sat-card header .gx-icon");
		await icon.waitFor();
		expect(await icon.evaluate((element) => getComputedStyle(element).fill)).toBe(color);
	} finally {
		await page.context().close();
	}
});

test("facet and pass rows do not animate paint when reduced motion is requested", async () => {
	const page = await openApp();
	try {
		await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
		const facet = page.locator(".gx-sat-row").first();
		await facet.waitFor();
		const duration = (selector: string) => page.locator(selector).first().evaluate((element) => Math.max(...getComputedStyle(element).transitionDuration.split(",").map(Number.parseFloat)));
		expect(await duration(".gx-sat-row")).toBe(0);
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.getByRole("complementary", { name: "Pass planner" });
		await planner.getByRole("spinbutton", { name: "Latitude", exact: true }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude", exact: true }).fill("9");
		await planner.getByRole("button", { name: "Find imaging passes" }).click();
		await page.locator(".gx-sat-pass").first().waitFor();
		expect(await duration(".gx-sat-pass")).toBe(0);
		await page.emulateMedia({ reducedMotion: "no-preference" });
		expect(await duration(".gx-sat-pass")).toBe(0.12);
		await page.getByRole("button", { name: "Sensor capabilities", exact: true }).click();
		expect(await duration(".gx-sat-row")).toBe(0.12);
	} finally {
		await page.context().close();
	}
});

test("mounted launch-year slider retains a track, selected interval and handles in both forced palettes", async () => {
	const page = await openApp();
	try {
		const slider = page.locator(".gx-sat-slider");
		await slider.waitFor();
		const styles = () => slider.evaluate((element) => {
			const track = element.querySelector(".bp6-slider-track") as HTMLElement;
			const selected = track.querySelector(".bp6-intent-primary") as HTMLElement;
			const handle = element.querySelector(".bp6-slider-handle") as HTMLElement;
			const panel = element.closest(".gx-sat-panel") as HTMLElement;
			return {
				trackBorder: getComputedStyle(track).borderTopStyle,
				handleBorder: getComputedStyle(handle).borderTopStyle,
				selectedVisible: getComputedStyle(selected).backgroundColor !== getComputedStyle(panel).backgroundColor,
				selectedWidth: selected.getBoundingClientRect().width,
			};
		});
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			expect(await styles()).toMatchObject({ trackBorder: "solid", handleBorder: "solid", selectedVisible: true });
		}
		await page.emulateMedia({ forcedColors: "none" });
		const normal = await styles();
		expect(normal).toMatchObject({ trackBorder: "none", handleBorder: "none", selectedVisible: true });
		expect(normal.selectedWidth).toBeGreaterThan(0);
	} finally {
		await page.context().close();
	}
});

test("mounted time needle remains visible in both forced palettes without changing normal paint", async () => {
	const page = await openApp();
	try {
		const needle = page.locator(".gx-sat-tl-needle");
		await needle.waitFor();
		const paint = () => needle.evaluate((element) => {
			const style = getComputedStyle(element);
			return { border: style.borderLeftStyle, borderWidth: style.borderLeftWidth, width: element.getBoundingClientRect().width };
		});
		await page.emulateMedia({ forcedColors: "none" });
		expect(await paint()).toEqual({ border: "none", borderWidth: "0px", width: 1 });
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			expect(await paint()).toEqual({ border: "solid", borderWidth: "1px", width: 1 });
		}
	} finally {
		await page.context().close();
	}
});

test("mounted total-count pill keeps its boundary in both forced palettes", async () => {
	const page = await openApp();
	try {
		const total = page.locator(".gx-sat-total");
		await total.waitFor();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const paint = await total.evaluate((element) => {
				const style = getComputedStyle(element);
				const panel = getComputedStyle(element.closest(".gx-sat-panel") as HTMLElement);
				return { backgroundDiffers: style.backgroundColor !== panel.backgroundColor, border: style.borderTopStyle };
			});
			expect(paint.backgroundDiffers || paint.border === "solid").toBe(true);
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await total.evaluate((element) => getComputedStyle(element).borderTopStyle)).toBe("none");
	} finally {
		await page.context().close();
	}
});

test("mounted launch-year endpoint chips keep their boundary in both forced palettes", async () => {
	const page = await openApp();
	try {
		const chips = page.locator(".gx-sat-years span");
		await chips.first().waitFor();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const paint = await chips.first().evaluate((element) => {
				const style = getComputedStyle(element);
				const panel = getComputedStyle(element.closest(".gx-sat-panel") as HTMLElement);
				return { backgroundDiffers: style.backgroundColor !== panel.backgroundColor, border: style.borderTopStyle };
			});
			expect(paint.backgroundDiffers || paint.border === "solid").toBe(true);
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await chips.first().evaluate((element) => getComputedStyle(element).borderTopStyle)).toBe("none");
	} finally {
		await page.context().close();
	}
});

test("mounted facet selection remains visible in forced colors", async () => {
	const page = await openApp();
	try {
		const row = page.locator(".gx-sat-row").filter({ hasText: "Coastal survey" });
		await row.click();
		expect(await row.getAttribute("aria-pressed")).toBe("true");
		expect(await row.evaluate((element) => getComputedStyle(element).borderTopStyle)).toBe("solid");
	} finally {
		await page.context().close();
	}
});

test("mounted selected sensor remains visible after pointer focus in forced colors", async () => {
	const page = await openApp();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.getByRole("complementary", { name: "Pass planner" });
		const sensor = planner.getByRole("button", { name: "MSI" });
		await sensor.click();
		expect(await sensor.getAttribute("aria-pressed")).toBe("true");
		expect(await sensor.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe("2px");
	} finally {
		await page.context().close();
	}
});

test("mounted selected pass retains selection and keyboard focus cues in forced colors", async () => {
	const page = await openApp();
	try {
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.getByRole("complementary", { name: "Pass planner" });
		await planner.getByRole("spinbutton", { name: "Latitude", exact: true }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude", exact: true }).fill("9");
		await planner.getByRole("button", { name: "Find imaging passes" }).click();
		const pass = planner.locator(".gx-sat-pass");
		await pass.click();
		expect(await pass.getAttribute("class")).toContain("bp6-active");
		expect(await pass.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe("2px");
		await page.keyboard.press("Tab");
		await pass.focus();
		expect(await pass.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
	} finally {
		await page.context().close();
	}
});
