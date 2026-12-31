import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { Button, ButtonGroup, Menu, MenuItem, Popover } from "@blueprintjs/core";
import { chromium, type Page } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { TrackCard } from "../../web/gotham/gaia-panels";
import { IconFor } from "../../web/gotham/ui";

const css = (path: string) => Bun.file(new URL(path, import.meta.url)).text();

const fontStyles = async () => {
	const fonts = [
		[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
		[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	] as const;
	const faces = await Promise.all(fonts.map(async ([weight, hash]) => {
		const bytes = await Bun.file(new URL(`../../bundles/frontend/${hash}.woff2`, import.meta.url)).arrayBuffer();
		return `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};src:url(data:font/woff2;base64,${Buffer.from(bytes).toString("base64")}) format("woff2")}`;
	}));
	return faces.join("\n");
};

const cardStyles = () => Promise.all([
	fontStyles(),
	css("../../node_modules/@blueprintjs/core/lib/css/blueprint.css"),
	css("../../web/gotham/gotham.css"),
	css("../../web/gotham/gaia-track-card.css"),
	css("../../web/gotham/gaia-track-states.css"),
]);

const waitForFonts = async (page: Page) => {
	expect(await page.evaluate(async () => {
		await Promise.all([document.fonts.load("400 12px source-sans-pro"), document.fonts.load("600 14px source-sans-pro")]);
		await document.fonts.ready;
		return [...document.fonts].filter((face) => face.family === "source-sans-pro" && face.status === "loaded").length;
	})).toBe(2);
};

test("keeps long live-feed labels, values and timestamps inside the track pane", async () => {
	const styles = await cardStyles();
	const html = renderToStaticMarkup(
		<TrackCard name={"Harbor shuttle ".repeat(12)} type={"DeliveryVan".repeat(8)} stale updatedAt="2025-05-07T18:04:05Z" properties={[{ label: "ReceiverIdentifier".repeat(8), value: "delivery-van-identifier".repeat(8) }]} />,
	);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 352, height: 1000 } });
		for (const width of [63, 104, 124, 176, 326]) {
			await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><main style="width:${width}px;overflow-wrap:anywhere">${html}</main></body></html>`);
			await waitForFonts(page);
			const sizes = await page.locator(".gx-track-card").evaluate((card) => {
				const status = card.querySelector(".gx-track-card-status");
				if (!status) throw new Error("Missing track status");
				const property = card.querySelector(".gx-track-card-properties > div");
				if (!property) throw new Error("Missing property row");
				return { overflow: card.scrollWidth > card.clientWidth, statusHeight: status.getBoundingClientRect().height, statusTextHeight: getComputedStyle(status).lineHeight, propertySize: getComputedStyle(property).fontSize };
			});
			expect(sizes.overflow).toBe(false);
			expect(sizes.statusHeight).toBe(18);
			expect(sizes.statusTextHeight).toBe("16px");
			expect(sizes.propertySize).toBe("12px");
			const heading = page.locator(".gx-track-card h3");
			const type = page.locator(".gx-track-card-type");
			const headingBox = await heading.boundingBox();
			const typeBox = await type.boundingBox();
			expect(headingBox?.height).toBe(18);
			expect(typeBox?.height).toBe(16);
			expect(headingBox?.width).toBeGreaterThanOrEqual(width === 63 ? 37 : 48);
			expect(typeBox?.width).toBeGreaterThanOrEqual(width === 63 ? 37 : 48);
			expect(await heading.getAttribute("title")).toBe("Harbor shuttle ".repeat(12));
			expect(await type.getAttribute("title")).toBe("DeliveryVan".repeat(8));
			const timestamp = page.locator(".gx-track-card-updated");
			expect(await timestamp.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
			expect(await timestamp.textContent()).toContain("7 May 2025, 18:04:05 UTC");
			expect((await timestamp.locator("svg").boundingBox())?.width).toBe(12);
		}
	} finally {
		await browser.close();
	}
});

test("keeps a short track name visible when a narrow card grows", async () => {
	const styles = await cardStyles();
	const html = renderToStaticMarkup(<TrackCard name="Harbor shuttle 4" type="Delivery van" properties={[]} updatedAt="2025-05-07T18:04:05Z" />);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
		for (const width of [158, 159, 225, 226]) {
			await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><main style="width:${width}px">${html}</main></body></html>`);
			await waitForFonts(page);
			const title = page.locator(".gx-track-card h3");
			expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		}
	} finally {
		await browser.close();
	}
});

test("gives narrow track property labels and values the full row width", async () => {
	const styles = await cardStyles();
	const html = renderToStaticMarkup(<TrackCard name="Harbor shuttle 4" type="Vessel" properties={[{ label: "Service district", value: "Pier 12" }]} />);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><main style="width:103px">${html}</main></body></html>`);
		await waitForFonts(page);
		const row = page.locator(".gx-track-card-properties > div");
		const geometry = () => row.evaluate((element) => {
			const label = element.querySelector("dt")?.getBoundingClientRect();
			const value = element.querySelector("dd")?.getBoundingClientRect();
			if (!label || !value) throw new Error("Missing track property");
			return { rowWidth: element.getBoundingClientRect().width, labelWidth: label.width, labelHeight: label.height, valueWidth: value.width, gap: value.top - label.bottom };
		});
		const narrow = await geometry();
		expect(narrow.labelWidth).toBe(narrow.rowWidth);
		expect(narrow.valueWidth).toBe(narrow.rowWidth);
		expect(narrow.labelHeight).toBe(17);
		expect(narrow.gap).toBe(2);
		await page.locator("main").evaluate((main) => { main.style.width = "299px"; });
		const wide = await geometry();
		expect(wide.labelWidth).toBeLessThan(wide.rowWidth);
		expect(wide.gap).toBe(-17);
	} finally {
		await browser.close();
	}
});

test("keeps live, stale and secondary card text readable", async () => {
	const styles = await cardStyles();
	const cards = [
		<TrackCard key="live" name="Harbor shuttle" type="Vessel" properties={[]} updatedAt="2025-05-07T18:04:05Z" />,
		<TrackCard key="stale" name="Field crew 12" type="Crew" properties={[]} updatedAt="2025-05-07T18:04:05Z" stale />,
	];
	const html = cards.map((card) => renderToStaticMarkup(card)).join("");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 352, height: 260 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${html}</body></html>`);
		await waitForFonts(page);
		const ratio = (foreground: string, background: string) => page.evaluate(([fg, bg]) => {
			const channel = (hex: string, start: number) => {
				const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
				return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
			};
			const luminance = (hex: string) => 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
			const light = Math.max(luminance(fg), luminance(bg));
			const dark = Math.min(luminance(fg), luminance(bg));
			return (light + 0.05) / (dark + 0.05);
		}, [foreground, background]);
		for (const selector of [".gx-track-card-status:not(.gx-track-card-stale)", ".gx-track-card-stale"]) {
			const colors = await page.locator(selector).evaluate((element) => {
				const style = getComputedStyle(element);
				const hex = (rgb: string) => `#${rgb.match(/\d+/g)?.slice(0, 3).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
				return { foreground: hex(style.color), background: hex(style.backgroundColor) };
			});
			expect(await ratio(colors.foreground, colors.background)).toBeGreaterThan(7);
		}
		const secondary = await page.locator(".gx-track-card-type").first().evaluate((element) => {
			const style = getComputedStyle(element);
			const card = getComputedStyle(element.closest(".gx-track-card") as Element);
			return [style.color, card.backgroundColor].map((rgb) => `#${rgb.match(/\d+/g)?.slice(0, 3).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`);
		});
		expect(await ratio(secondary[0], secondary[1])).toBeGreaterThan(4.5);
	} finally {
		await browser.close();
	}
});

test("keeps secondary text readable on default, hovered and followed card surfaces", async () => {
	const styles = await cardStyles();
	const html = renderToStaticMarkup(
		<TrackCard name="Harbor shuttle" type="Vessel" properties={[{ label: "Route", value: "Pier 12" }]} actions={<button type="button">Follow on map</button>} />,
	);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 360, height: 420 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><main class="gx-track-panel">${html}</main></body></html>`);
		await waitForFonts(page);
		const card = page.locator(".gx-track-card");
		const contrast = async () => card.evaluate((element) => {
			const rgb = (value: string) => value.match(/\d+/g)?.slice(0, 3).map(Number) ?? [];
			const luminance = (color: number[]) => {
				const [r, g, b] = color.map((channel) => {
					const value = channel / 255;
					return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
				});
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const background = luminance(rgb(getComputedStyle(element).backgroundColor));
			const secondary = element.querySelector(".gx-track-card-type");
			if (!secondary) throw new Error("Missing track type");
			const foreground = luminance(rgb(getComputedStyle(secondary).color));
			return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
		});
		const background = () => card.evaluate((element) => getComputedStyle(element).backgroundColor);
		expect(await background()).toBe("rgb(56, 62, 71)");
		expect(await contrast()).toBeGreaterThan(4.5);
		await card.hover();
		expect(await background()).toBe("rgb(47, 52, 60)");
		expect(await contrast()).toBeGreaterThan(4.5);
		await page.evaluate(() => document.querySelector(".gx-track-card")?.classList.add("gx-track-card-selected"));
		expect(await background()).toBe("rgb(33, 59, 89)");
		expect(await contrast()).toBeGreaterThan(4.5);
		await card.getByRole("button").focus();
		expect(await card.evaluate((element) => element.matches(":focus-within"))).toBe(true);
		expect(await contrast()).toBeGreaterThan(4.5);
	} finally {
		await browser.close();
	}
});

test("keeps live and stale badges bounded when forced colors remove their fills", async () => {
	const styles = await cardStyles();
	const cards = [
		<TrackCard key="live" name="Harbor shuttle" type="Vessel" properties={[]} updatedAt="2025-05-07T18:04:05Z" />,
		<TrackCard key="stale" name="Field crew 12" type="Crew" properties={[]} updatedAt="2025-05-07T18:04:05Z" stale />,
	];
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ forcedColors: "active", viewport: { width: 352, height: 260 } });
		const page = await context.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${cards.map((card) => renderToStaticMarkup(card)).join("")}</body></html>`);
		await waitForFonts(page);
		const badges = await page.locator(".gx-track-card-status").evaluateAll((elements) => elements.map((element) => {
			const style = getComputedStyle(element);
			return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset };
		}));
		expect(badges).toEqual([
			{ outlineStyle: "solid", outlineWidth: "1px", outlineOffset: "-1px" },
			{ outlineStyle: "solid", outlineWidth: "1px", outlineOffset: "-1px" },
		]);
		const dots = await page.locator(".gx-track-card-status").evaluateAll((elements) => elements.map((element) => {
			const dot = getComputedStyle(element, "::before");
			return { dot: dot.backgroundColor, text: getComputedStyle(element).color };
		}));
		for (const { dot, text } of dots) expect(dot).toBe(text);
	} finally {
		await browser.close();
	}
});

test("keeps icon actions evenly sized and reachable in a constrained track card", async () => {
	const styles = await cardStyles();
	const html = renderToStaticMarkup(
		<TrackCard
			name="Harbor shuttle"
			type="Vessel"
			properties={[]}
			actions={
				<ButtonGroup variant="minimal">
					<Button small icon={<IconFor name="locate" size={16} />} aria-label="Follow on map" />
					<Button small icon={<IconFor name="bookmark" size={16} />} aria-label="Add to my objects" />
					<Button small icon={<IconFor name="clipboard" size={16} />} aria-label="Assign task" />
					<Popover content={<Menu><MenuItem text="Center on map" /></Menu>}>
						<Button small icon={<span className="bp6-icon"><IconFor name="more" size={16} /></span>} aria-label="More actions" />
					</Popover>
				</ButtonGroup>
			}
		/>,
	);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 352, height: 200 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><main style="width:104px">${html}</main></body></html>`);
		await waitForFonts(page);
		const footer = page.locator(".gx-track-card-actions");
		const buttons = footer.getByRole("button");
		expect(await buttons.count()).toBe(4);
		const footerBox = await footer.boundingBox();
		if (!footerBox) throw new Error("Missing track action footer");
		for (const button of await buttons.all()) {
			const box = await button.boundingBox();
			if (!box) throw new Error("Missing track action button");
			expect(box.width).toBe(28);
			expect(box.height).toBe(28);
			expect(box.x + box.width).toBeLessThanOrEqual(footerBox.x + footerBox.width);
		}
		const first = await buttons.first().boundingBox();
		const last = await buttons.last().boundingBox();
		if (!first || !last) throw new Error("Missing track action bounds");
		expect(last.y).toBeGreaterThan(first.y);
		const glyph = await buttons.last().locator("svg").boundingBox();
		expect(glyph?.width).toBe(16);
		expect(glyph?.height).toBe(16);
		await buttons.first().focus();
		for (const button of (await buttons.all()).slice(1)) {
			await page.keyboard.press("Tab");
			expect(await button.evaluate((element) => document.activeElement === element)).toBe(true);
		}
	} finally {
		await browser.close();
	}
});

test("separates track cards and the pagination button in the mounted list", async () => {
	const build = await Bun.build({ entrypoints: [fileURLToPath(new URL("fixtures/gaia-track-list.tsx", import.meta.url))], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	const js = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!js || !build.success) throw new Error(build.logs.join("\n"));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 400, height: 720 } });
		await page.setContent('<html class="bp6-dark"><head></head><body class="bp6-dark"><div id="root"></div></body></html>');
		await page.addStyleTag({ content: await fontStyles() });
		await page.addStyleTag({ content: await css("../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ content: await css("../../web/gotham/gotham.css") });
		for (const output of build.outputs.filter((entry) => entry.path.endsWith(".css"))) await page.addStyleTag({ content: await output.text() });
		await page.addScriptTag({ content: await js.text() });
		await waitForFonts(page);
		const cards = page.locator(".gx-track-card");
		const headingStyle = await cards.first().locator("h3").evaluate((heading) => {
			const style = getComputedStyle(heading);
			return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, height: style.lineHeight };
		});
		expect(headingStyle.family).toContain("source-sans-pro");
		expect(headingStyle.size).toBe("14px");
		expect(headingStyle.weight).toBe("600");
		expect(headingStyle.height).toBe("18px");
		const boxes = await cards.evaluateAll((items) => items.map((card) => {
			const rect = card.getBoundingClientRect();
			return { top: rect.top, bottom: rect.bottom };
		}));
		expect(boxes).toHaveLength(50);
		expect(boxes[1].top - boxes[0].bottom).toBe(6);
		expect(boxes[2].top - boxes[1].bottom).toBe(6);
		const moreTop = await page.getByRole("button", { name: "Show more tracks", exact: true }).evaluate((button) => button.getBoundingClientRect().top);
		expect(moreTop - boxes[49].bottom).toBe(6);
		const followed = cards.nth(1);
		expect(await followed.evaluate((card) => getComputedStyle(card).backgroundColor)).toBe("rgb(33, 59, 89)");
		await followed.hover();
		expect(await followed.evaluate((card) => getComputedStyle(card).backgroundColor)).toBe("rgb(33, 59, 89)");
		const actions = cards.first().locator(".gx-track-card-actions").getByRole("button");
		expect(await actions.count()).toBe(4);
		for (const button of await actions.all()) {
			const box = await button.boundingBox();
			expect(box?.width).toBe(28);
			expect(box?.height).toBe(28);
			const glyph = await button.locator("svg").boundingBox();
			expect(glyph?.width).toBe(16);
			expect(glyph?.height).toBe(16);
			if (!box || !glyph) throw new Error("Missing track action geometry");
			expect(glyph.x - box.x).toBe(6);
			expect(glyph.y - box.y).toBe(6);
		}
	} finally {
		await browser.close();
	}
});
