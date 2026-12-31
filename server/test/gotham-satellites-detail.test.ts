import { expect, test } from "bun:test";
import { join } from "node:path";
import { getIconPaths } from "@blueprintjs/icons";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("satellite facets and layers retain long names without overlapping controls", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const label = `Earth observation ${"coastal-restoration-".repeat(25)}`;
	const longSensor = `coastal_multispectral_${"imaging_".repeat(25)}`;
	let includeResolution = true;
	let useLongSensor = false;
	let layerError = false;
	const failure = `coastal_receiver_${"unavailable_".repeat(30)}`;
	const observer = { id: 100, name: `Coastal observation ${"sentinel-".repeat(15)}`, type: label, country: "Civilian", orbit: "SSO", sensor: "Optical", resolution: 10, launched: 2024, perigee: 500, apogee: 510, period: 95, e: [] };
	const satellites = [observer, ...Array.from({ length: 1000 }, (_, i) => ({ ...observer, id: 200 + i, name: `Weather observer ${i + 1}`, type: "Weather", launched: 2023 }))];
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/live/sources") return Response.json({ data: [{ id: "coastal", name: label, kind: "geojson", refreshSeconds: 60, color: "#72CA9B", icon: "layer", builtin: false }, { id: "survey", name: "Ocean survey", kind: "tle", refreshSeconds: 60, color: "#ab34cd", icon: "satellite", builtin: false }] });
			if (path === "/gotham/api/live/sources/coastal/data") return Response.json({ id: "coastal", kind: "geojson", fetchedAt: new Date().toISOString(), error: layerError ? failure : undefined, features: layerError ? [] : [{ id: "station", name: "Coastal imaging station", geometry: { type: "Point", coordinates: [-30, 20] }, props: { status: "available" }, source: "coastal" }] });
			if (path === "/gotham/api/live/sources/survey/data") return Response.json({ id: "survey", kind: "tle", fetchedAt: new Date().toISOString(), orbits: [{ NORAD_CAT_ID: 12345, OBJECT_NAME: "Ocean observer", EPOCH: "2026-01-01T00:00:00Z", MEAN_MOTION: 15, ECCENTRICITY: 0.001, INCLINATION: 98, RA_OF_ASC_NODE: 0, ARG_OF_PERICENTER: 0, MEAN_ANOMALY: 0 }] });
			if (path === "/gotham/api/satellites") return Response.json({ count: satellites.length, refreshedAt: null, satellites: satellites.map((satellite) => ({ ...satellite, sensor: useLongSensor ? longSensor : satellite.sensor, resolution: includeResolution ? satellite.resolution : undefined })) });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.route("https://**/*", (route) => route.abort());
		await page.addInitScript(() => {
			window.Worker = class {
				onmessage?: (event: { data: unknown }) => void;
				count = 0;
				postMessage(message: { type: string; req: number; sats?: unknown[]; time?: number }) {
					if (message.type === "load") {
						this.count = message.sats?.length ?? 0;
						setTimeout(() => this.onmessage?.({ data: { type: "loaded", count: this.count } }), 0);
						return;
					}
					if (message.type === "tick") {
						const time = message.time ?? Date.now();
						const pos = new Float32Array(this.count * 3);
						const vel = new Float32Array(this.count * 3);
						const d = (time - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
						const gDeg = (280.46061837 + 360.98564736629 * d) % 360;
						const deg = Math.PI / 180;
						const angle = (gDeg < 0 ? gDeg + 360 : gDeg) * deg - 30 * deg;
						const r = 6871;
						pos.set([r * Math.cos(20 * deg) * Math.cos(angle), r * Math.cos(20 * deg) * Math.sin(angle), r * Math.sin(20 * deg)], 0);
						setTimeout(() => this.onmessage?.({ data: { type: "state", pos, vel, time } }), 0);
						return;
					}
					if (message.type !== "passes") return;
					setTimeout(() => this.onmessage?.({ data: { type: "passes", req: message.req, total: 1, passes: [{ id: 100, start: 1768478400000, end: 1768479000000, peak: 1768478700000, elevation: 62, distance: 120 }] } }), 0);
				}
				terminate() {}
			} as unknown as typeof Worker;
		});
		await page.goto(`${server.url}workspace/satellites`);
		const row = page.locator(".gx-sat-row").filter({ hasText: label });
		await row.waitFor({ timeout: 5000 });
		const geometry = await row.evaluate((element) => {
			const label = element.querySelector(".gx-sat-label") as HTMLElement;
			const count = element.querySelector(".gx-sat-count") as HTMLElement;
			const bar = element.querySelector(".gx-sat-bar") as HTMLElement;
			return { contained: element.scrollWidth <= element.clientWidth, separate: label.getBoundingClientRect().right <= count.getBoundingClientRect().left, barContained: bar.getBoundingClientRect().right <= element.getBoundingClientRect().right, labelWidth: label.clientWidth };
		});
		expect(geometry.contained).toBe(true);
		expect(geometry.separate).toBe(true);
		expect(geometry.barContained).toBe(true);
		expect(geometry.labelWidth).toBeGreaterThan(20);
		expect(await row.locator(".gx-sat-count").textContent()).toBe("1");
		expect(await row.locator(".gx-sat-bar span").evaluate((element: HTMLElement) => ({ ratio: element.style.width, pixels: element.getBoundingClientRect().width }))).toEqual({ ratio: "0.1%", pixels: 1 });
		await row.click();
		expect(await row.getAttribute("class")).toContain("gx-on");
		const otherType = page.locator(".gx-sat-row").filter({ hasText: "Weather" });
		const dimmedContrast = () => otherType.evaluate(async (element) => {
			const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
			const blend = (front: number[], back: number[], opacity: number) => front.slice(0, 3).map((value, index) => value * opacity + back[index] * (1 - opacity));
			const luminance = (values: number[]) => values.reduce((sum, value, index) => {
				const channel = value / 255;
				return sum + (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index];
			}, 0);
			await Promise.all(element.getAnimations().map((animation) => animation.finished));
			const rowStyle = getComputedStyle(element);
			const background = parse(getComputedStyle(element.closest(".gx-sat-panel") as HTMLElement).backgroundColor);
			const rowBackground = parse(rowStyle.backgroundColor);
			const opacity = Number(rowStyle.opacity);
			const visibleBackground = blend(rowBackground, background, (rowBackground[3] ?? 1) * opacity);
			return [".gx-sat-label-text", ".gx-sat-count"].map((selector) => {
				const color = parse(getComputedStyle(element.querySelector(selector) as HTMLElement).color);
				const foreground = blend(color, visibleBackground, (color[3] ?? 1) * opacity);
				return (luminance(foreground) + 0.05) / (luminance(visibleBackground) + 0.05);
			});
		});
		await page.mouse.move(1000, 100);
		for (const contrast of await dimmedContrast()) expect(contrast).toBeGreaterThanOrEqual(4.5);
		await otherType.hover();
		for (const contrast of await dimmedContrast()) expect(contrast).toBeGreaterThanOrEqual(4.5);
		await otherType.click();
		expect(await otherType.getAttribute("aria-pressed")).toBe("true");
		await otherType.click();
		await row.click();
		expect(await row.getAttribute("class")).not.toContain("gx-on");
		const text = row.locator(".gx-sat-label-text");
		expect(await text.textContent()).toBe(label);
		expect(await text.evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
		expect(await row.locator(".gx-sat-label").getAttribute("title")).toBe(label);
		const total = page.locator(".gx-sat-total");
		expect(await total.evaluate((element) => element.clientHeight)).toBe(34);
		for (const viewport of [{ width: 640, height: 640 }, { width: 320, height: 568 }]) {
			await page.setViewportSize(viewport);
			const { height, scrollHeight } = await total.evaluate((element) => ({ height: element.clientHeight, scrollHeight: element.scrollHeight }));
			expect(scrollHeight).toBeLessThanOrEqual(height);
			expect(await row.evaluate((element) => {
				const count = element.querySelector(".gx-sat-count") as HTMLElement;
				const bar = element.querySelector(".gx-sat-bar") as HTMLElement;
				const bounds = element.getBoundingClientRect();
				return { contained: element.scrollWidth <= element.clientWidth, countInside: count.getBoundingClientRect().right <= bounds.right, barInside: bar.getBoundingClientRect().right <= bounds.right };
			})).toEqual({ contained: true, countInside: true, barInside: true });
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		const layers = page.getByRole("complementary", { name: "Layers" });
		await page.setViewportSize({ width: 320, height: 568 });
		await layers.getByRole("button", { name: "Add layer" }).click();
		const longOption = page.getByRole("option", { name: label });
		await longOption.waitFor();
		expect(await longOption.evaluate((element) => {
			const menu = element.closest(".bp6-menu") as HTMLElement;
			const text = element.querySelector(".bp6-text-overflow-ellipsis") as HTMLElement;
			return { contained: menu.offsetWidth <= innerWidth, truncated: text.scrollWidth > text.clientWidth, title: text.title };
		})).toEqual({ contained: true, truncated: true, title: label });
		await longOption.click();
		await page.keyboard.press("Escape");
		await page.locator(".gx-sat-add-menu").waitFor({ state: "detached" });
		await page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer" }).click();
		const globeOption = page.getByRole("option", { name: label });
		await globeOption.waitFor();
		expect(await globeOption.evaluate((element) => {
			const menu = element.closest(".bp6-menu") as HTMLElement;
			const text = element.querySelector(".bp6-text-overflow-ellipsis") as HTMLElement;
			return { contained: menu.offsetWidth <= innerWidth, truncated: text.scrollWidth > text.clientWidth, title: text.title };
		})).toEqual({ contained: true, truncated: true, title: label });
		await globeOption.press("Escape");
		await page.locator(".gx-sat-add-menu").waitFor({ state: "detached" });
		await page.setViewportSize({ width: 1280, height: 800 });
		const canvas = page.getByLabel("Satellite globe");
		const bounds = await canvas.boundingBox();
		if (!bounds) throw new Error("Missing globe bounds");
		await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
		await page.locator(".gx-sat-card").filter({ hasText: "Coastal imaging station" }).waitFor();
		expect(await page.locator(".gx-sat-card header .gx-icon path").evaluateAll((elements) => elements.map((element) => element.getAttribute("d")))).toEqual(getIconPaths("layer", 16) ?? []);
		expect(await page.locator(".gx-sat-card header .gx-icon").evaluate((element) => getComputedStyle(element).fill)).toBe("rgb(114, 202, 155)");
		await page.getByRole("button", { name: "Close details" }).click();
		const layer = layers.locator(".gx-sat-layer");
		await layer.waitFor();
		expect(await layer.locator(".gx-sat-label").getAttribute("title")).toBe(label);
		expect(await layer.locator(".gx-sat-label-text").textContent()).toBe(label);
		expect(await layer.locator(".gx-sat-label-text").evaluate((element) => ({ ellipsis: getComputedStyle(element).textOverflow, truncated: element.scrollWidth > element.clientWidth }))).toEqual({ ellipsis: "ellipsis", truncated: true });
		for (const viewport of [{ width: 1280, height: 800 }, { width: 640, height: 640 }, { width: 320, height: 568 }]) {
			await page.setViewportSize(viewport);
			expect(await layer.evaluate((element) => {
				const label = element.querySelector(".gx-sat-label") as HTMLElement;
				const count = element.querySelector(".gx-sat-count") as HTMLElement;
				const button = element.querySelector("button") as HTMLElement;
				const bounds = element.getBoundingClientRect();
				return { separate: label.getBoundingClientRect().right <= count.getBoundingClientRect().left, contained: element.scrollWidth <= element.clientWidth, buttonInside: button.getBoundingClientRect().right <= bounds.right };
			})).toEqual({ separate: true, contained: true, buttonInside: true });
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		await layer.getByRole("button", { name: `Remove ${label}` }).click();
		expect(await layers.locator(".gx-sat-layer").count()).toBe(0);
		await page.setViewportSize({ width: 320, height: 568 });
		const compactBounds = await canvas.boundingBox();
		if (!compactBounds) throw new Error("Missing compact globe bounds");
		await canvas.click({ button: "right", position: { x: compactBounds.width / 2, y: compactBounds.height / 2 } });
		const showOption = page.locator(".gx-sat-menu .bp6-menu-item").filter({ hasText: `Show ${observer.name}` });
		await showOption.waitFor();
		expect(await showOption.evaluate((element) => {
			const menu = element.closest(".bp6-menu") as HTMLElement;
			const text = element.querySelector(".bp6-text-overflow-ellipsis") as HTMLElement;
			return { contained: menu.offsetWidth <= innerWidth, truncated: text.scrollWidth > text.clientWidth, title: text.title };
		})).toEqual({ contained: true, truncated: true, title: `Show ${observer.name}` });
		await page.locator(".bp6-context-menu-backdrop.bp6-popover-appear-done, .bp6-context-menu-backdrop.bp6-popover-enter-done").waitFor();
		await showOption.focus();
		await page.keyboard.press("Escape");
		await page.locator(".gx-sat-context-menu").waitFor({ state: "detached" });
		await page.locator(".bp6-context-menu-backdrop").waitFor({ state: "detached" });
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.getByRole("button", { name: "Pass planner", exact: true }).click();
		const coordinates = page.locator(".gx-sat-pair input");
		await coordinates.nth(0).fill("37.7");
		await coordinates.nth(1).fill("-122.4");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		expect(await page.locator(".gx-sat-pass-meta").textContent()).toBe("Optical 10 m");
		await page.setViewportSize({ width: 360, height: 640 });
		expect(await page.locator(".gx-sat-pass-name").getAttribute("title")).toBe(observer.name);
		expect(await page.locator(".gx-sat-pass").evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			const name = element.querySelector(".gx-sat-pass-name") as HTMLElement;
			const label = element.querySelector(".bp6-menu-item-label") as HTMLElement;
			return { contained: element.scrollWidth <= element.clientWidth, labelInside: label.getBoundingClientRect().right <= bounds.right, nameTruncated: name.scrollWidth > name.clientWidth };
		})).toEqual({ contained: true, labelInside: true, nameTruncated: true });
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.locator(".gx-sat-pass").click();
		const heading = page.locator(".gx-sat-card h2");
		expect(await heading.textContent()).toBe(observer.name);
		expect(await heading.getAttribute("title")).toBe(observer.name);
		expect(await heading.evaluate((element) => ({ ellipsis: getComputedStyle(element).textOverflow, truncated: element.scrollWidth > element.clientWidth }))).toEqual({ ellipsis: "ellipsis", truncated: true });
		const cardGeometry = await page.locator(".gx-sat-card").evaluate((card) => {
			const list = card.querySelector("dl") as HTMLElement;
			const key = document.createElement("dt");
			const value = document.createElement("dd");
			key.textContent = "coastal_water_surface_temperature_daily_quality_assurance_flag";
			value.textContent = "Valid";
			list.append(key, value);
			const bounds = card.getBoundingClientRect();
			const result = { contained: card.scrollWidth <= card.clientWidth, valueInside: value.getBoundingClientRect().right <= bounds.right };
			key.remove();
			value.remove();
			return result;
		});
		expect(cardGeometry).toEqual({ contained: true, valueInside: true });
		await page.getByRole("button", { name: "Close details" }).click();
		expect(await page.locator(".gx-sat-card").count()).toBe(0);
		includeResolution = false;
		await page.reload();
		await page.locator(".gx-sat-row").first().waitFor();
		await page.getByRole("button", { name: "Pass planner", exact: true }).click();
		await page.locator(".gx-sat-pair input").nth(0).fill("37.7");
		await page.locator(".gx-sat-pair input").nth(1).fill("-122.4");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		expect(await page.locator(".gx-sat-pass-meta").textContent()).toBe("Optical");
		await page.locator(".gx-sat-pass").click();
		expect(await page.locator(".gx-sat-card dt").filter({ hasText: /^Sensor$/ }).locator("+ dd").textContent()).toBe("Optical");
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		await page.getByRole("complementary", { name: "Layers" }).getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: "Ocean survey" }).click();
		await page.keyboard.press("Escape");
		await page.locator(".gx-sat-add-menu").waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Sensor capabilities", exact: true }).click();
		const customRow = page.locator(".gx-sat-row").filter({ hasText: "Ocean survey" });
		await customRow.waitFor();
		expect(await customRow.locator("i").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(171, 52, 205)");
		expect(await page.locator(".gx-sat-row").filter({ hasText: "Weather" }).locator("i").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(104, 193, 238)");
		useLongSensor = true;
		await page.reload();
		await page.locator(".gx-sat-row").first().waitFor();
		await page.setViewportSize({ width: 360, height: 640 });
		await page.getByRole("button", { name: "Pass planner", exact: true }).click();
		await page.locator(".gx-sat-pair input").nth(0).fill("37.7");
		await page.locator(".gx-sat-pair input").nth(1).fill("-122.4");
		await page.getByRole("button", { name: "Find imaging passes" }).click();
		expect(await page.locator(".gx-sat-pass").evaluate((element) => {
			const meta = element.querySelector(".gx-sat-pass-meta") as HTMLElement;
			const badge = element.querySelector(".bp6-menu-item-label") as HTMLElement;
			const bounds = element.getBoundingClientRect();
			return { contained: element.scrollWidth <= element.clientWidth, metaInside: meta.getBoundingClientRect().right <= bounds.right, badgeInside: badge.getBoundingClientRect().right <= bounds.right };
		})).toEqual({ contained: true, metaInside: true, badgeInside: true });
		await page.setViewportSize({ width: 320, height: 568 });
		expect(await page.locator(".gx-sat-passes").evaluate((element) => {
			const scroll = element.closest(".gx-sat-scroll") as HTMLElement;
			const pass = element.querySelector(".gx-sat-pass") as HTMLElement;
			const badge = pass.querySelector(".bp6-menu-item-label") as HTMLElement;
			return { scrollContained: scroll.scrollWidth <= scroll.clientWidth, passContained: pass.scrollWidth <= pass.clientWidth, badgeInside: badge.getBoundingClientRect().right <= pass.getBoundingClientRect().right };
		})).toEqual({ scrollContained: true, passContained: true, badgeInside: true });
		layerError = true;
		await page.reload();
		await page.getByRole("button", { name: "Layers", exact: true }).click();
		await page.getByRole("complementary", { name: "Layers" }).getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: label }).click();
		await page.keyboard.press("Escape");
		await page.locator(".gx-sat-add-menu").waitFor({ state: "detached" });
		const alert = page.getByRole("alert").filter({ hasText: failure });
		await alert.waitFor();
		for (const viewport of [{ width: 1280, height: 800 }, { width: 320, height: 568 }]) {
			await page.setViewportSize(viewport);
			const { visibleWidth, textWidth } = await alert.evaluate((element) => ({ visibleWidth: element.clientWidth, textWidth: element.scrollWidth }));
			expect(textWidth).toBeLessThanOrEqual(visibleWidth);
			expect(await alert.textContent()).toBe(`${label}: ${failure}`);
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.getByRole("button", { name: "Sensor capabilities", exact: true }).click();
		await page.locator(".gx-sat-row").filter({ hasText: "Weather" }).click();
		await page.locator(".bp6-slider-handle").first().press("ArrowRight");
		const emptyStatus = page.getByRole("status").filter({ hasText: "No satellites match the filters." });
		await emptyStatus.waitFor();
		const emptySpacing = await emptyStatus.evaluate((element) => {
			const clear = element.nextElementSibling as HTMLElement;
			const section = clear.nextElementSibling as HTMLElement;
			return {
				stacked: clear.getBoundingClientRect().top >= element.getBoundingClientRect().bottom + 4,
				sectionGap: section.getBoundingClientRect().top - clear.getBoundingClientRect().bottom,
			};
		});
		expect(emptySpacing.stacked).toBe(true);
		expect(emptySpacing.sectionGap).toBeGreaterThanOrEqual(8);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
