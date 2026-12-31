import { expect, test } from "bun:test";
import { chromium, type Locator, type Page } from "playwright";

const origin = "http://localhost:8953";
const path = "/workspace/operation";
const longName = "CommunityGardenCoordinator".repeat(5);
const longTask = `VerifySeedSupply-${"greenhouse".repeat(22)}`;
const longType = `GardenSite${"Conservatory".repeat(20)}`;
const longObject = `CommunityGarden${"Greenhouse".repeat(20)}`;
const update = `Inventory reference: ${"gardensupplies".repeat(20)}`;

const room = {
	id: "garden",
	title: "Community garden",
	createdAt: "2026-06-12T12:00:00Z",
	updatedAt: "2026-06-12T12:00:00Z",
	status: "active",
	members: ["gardener"],
	objects: [{ type: longType, pk: "garden", title: longObject }],
	tasks: [{ id: "task", text: longTask, owner: "gardener", done: false }],
	log: [{ id: "update", at: "2026-06-12T12:00:00Z", author: "gardener", text: update }],
};
const gardener = { id: "gardener", username: "gardener", displayName: longName };

const contrastOnSurface = async (label: Locator, highlighted = false) => label.evaluate((element, highlighted) => {
	const luminance = (color: string) => {
		const channels = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map((value) => {
			const normalized = value / 255;
			return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
		});
		return channels.reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
	};
	const row = element.closest("li");
	const surface = element.closest(".gx-wr-card");
	if (!row || !surface) throw new Error("Missing text surface");
	const probe = document.createElement("span");
	probe.style.backgroundColor = highlighted ? "var(--gx-bg-hover)" : getComputedStyle(surface).backgroundColor;
	row.append(probe);
	const foreground = luminance(getComputedStyle(element).color);
	const background = luminance(getComputedStyle(probe).backgroundColor);
	probe.remove();
	return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
}, highlighted);

const settledBounds = async (page: Page, popover: Locator) => {
	await popover.waitFor();
	await page.waitForFunction(() => !document.querySelector(".bp6-popover-enter, .bp6-popover-appear"));
	return popover.boundingBox();
};

test("War Room keeps long text within cards, task columns and log cells", async () => {
	const previous = process.env.FOSSANTIR_PRODUCT;
	process.env.FOSSANTIR_PRODUCT = "gotham";
	const { default: gotham, gothamWorkspacePage } = await import("../services/gotham").finally(() => {
		if (previous === undefined) delete process.env.FOSSANTIR_PRODUCT;
		else process.env.FOSSANTIR_PRODUCT = previous;
	});
	const { product, setProduct } = await import("../lib/product-flavor");
	const priorProduct = product();
	if (priorProduct !== "gotham") await setProduct("gotham");
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1120, height: 750 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === path) {
				const shell = gothamWorkspacePage(path);
				if (!shell) throw new Error("War Room shell unavailable");
				return route.fulfill({ contentType: "text/html", body: await shell.text() });
			}
			if (url.pathname.startsWith("/gotham/assets/")) {
				const response = await gotham.handle({ req: new Request(url), method: "GET", path: url.pathname, url, body: async () => undefined });
				if (!response) return route.abort();
				return route.fulfill({ contentType: response.headers.get("content-type") ?? undefined, body: await response.text() });
			}
			if (url.pathname.startsWith("/assets/content-addressable-storage/frontend/") && url.pathname.endsWith(".woff2")) {
				const filename = url.pathname.split("/").at(-1);
				return route.fulfill({ contentType: "font/woff2", body: Buffer.from(await Bun.file(new URL(`../../bundles/frontend/${filename}`, import.meta.url)).arrayBuffer()) });
			}
			if (url.pathname === "/gotham/api/v1/rooms") return route.fulfill({ json: { data: [room] } });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: gardener });
			if (url.pathname === "/gotham/api/users") return route.fulfill({ json: { data: [{ id: "candidate", username: "CommunityGardenAccount".repeat(14), displayName: "River Morgan" }] } });
			if (url.pathname === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { gardener } } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}${path}`);
		await page.evaluate(() => document.fonts.ready);
		const ownerFacet = page.locator(".gx-wr-facet .gx-wr-ellipsis", { hasText: longName });
		await ownerFacet.waitFor();
		expect(await ownerFacet.getAttribute("title")).toBe(longName);
		const donutLabels = page.locator(".gx-wr-donut .gx-wr-ellipsis", { hasText: longName });
		await donutLabels.first().waitFor();
		expect(await donutLabels.count()).toBe(2);
		for (const label of await donutLabels.all()) expect(await label.getAttribute("title")).toBe(longName);
		const ownerDonut = await page.locator(".gx-wr-donut", { hasText: "Tasks by owner" }).evaluate((donut) => {
			const swatch = donut.querySelector(".gx-wr-swatch");
			const label = donut.querySelector(".gx-wr-ellipsis");
			if (!swatch || !label) throw new Error("Missing owner donut legend");
			const swatchRect = swatch.getBoundingClientRect();
			return {
				swatchWidth: swatchRect.width,
				swatchHeight: swatchRect.height,
				labelOverflow: label.getBoundingClientRect().right - donut.getBoundingClientRect().right,
				labelClip: getComputedStyle(label).overflow,
			};
		});
		expect(ownerDonut.swatchWidth).toBe(8);
		expect(ownerDonut.swatchHeight).toBe(8);
		expect(ownerDonut.labelOverflow).toBeLessThanOrEqual(1);
		expect(ownerDonut.labelClip).toBe("hidden");
		expect(await page.locator(".gx-wr-chart .gx-wr-ellipsis", { hasText: longName }).getAttribute("title")).toBe(longName);
		await page.getByRole("button", { name: "Log", exact: true }).click();
		const row = page.locator(".gx-wr-log li");
		await row.getByText(longName, { exact: true }).waitFor();
		expect(await contrastOnSurface(row.locator(".gx-wr-log-time"))).toBeGreaterThanOrEqual(4.5);
		expect(await contrastOnSurface(row.locator(".gx-wr-log-time"), true)).toBeGreaterThanOrEqual(4.5);
		const baseline = await page.addStyleTag({ content: "html.bp6-dark body.bp6-dark .gx-wr-log li > * { overflow-wrap: normal; }" });
		const before = await row.locator("b").evaluate((cell) => {
			const range = document.createRange();
			range.selectNodeContents(cell);
			return range.getBoundingClientRect().right - cell.getBoundingClientRect().right;
		});
		expect(before).toBeGreaterThan(100);
		if (process.env.FOSSANTIR_WARROOM_DETAIL_SHOTS) await page.screenshot({ path: `${process.env.FOSSANTIR_WARROOM_DETAIL_SHOTS}/log-before.png` });
		await baseline.evaluate((style) => style.remove());
		const measurements = await row.evaluate((element) =>
			Array.from(element.children).slice(1).map((cell) => {
				const range = document.createRange();
				range.selectNodeContents(cell);
				return { lines: range.getClientRects().length, overflow: range.getBoundingClientRect().right - cell.getBoundingClientRect().right };
			}),
		);
		for (const cell of measurements) {
			expect(cell.overflow).toBeLessThanOrEqual(1);
			expect(cell.lines).toBeGreaterThan(1);
		}
		await page.setViewportSize({ width: 320, height: 750 });
		await page.getByRole("button", { name: "Collapse facets" }).click();
		await page.locator(".gx-wr-side").evaluate((aside) => Promise.all((aside.parentElement?.getAnimations() ?? []).map((animation) => animation.finished)));
		const narrowBaseline = await page.addStyleTag({ content: "html.bp6-dark body.bp6-dark .gx-wr-log li { grid-template-columns: 120px 120px minmax(0, 1fr); gap: 12px; }" });
		const baselineOverflow = await row.evaluate((element) => {
			const pane = element.closest(".gx-wr-pane");
			const updateCell = element.lastElementChild;
			if (!pane || !updateCell) throw new Error("Missing log row");
			return updateCell.getBoundingClientRect().right - pane.getBoundingClientRect().right;
		});
		expect(baselineOverflow).toBeGreaterThan(1);
		await narrowBaseline.evaluate((style) => style.remove());
		const compactLog = await row.evaluate((element) => {
			const pane = element.closest(".gx-wr-pane");
			const updateCell = element.lastElementChild;
			if (!pane || !updateCell) throw new Error("Missing log row");
			const range = document.createRange();
			range.selectNodeContents(updateCell);
			return {
				rowOverflow: element.getBoundingClientRect().right - pane.getBoundingClientRect().right,
				updateOverflow: range.getBoundingClientRect().right - pane.getBoundingClientRect().right,
			};
		});
		expect(compactLog.rowOverflow).toBeLessThanOrEqual(1);
		expect(compactLog.updateOverflow).toBeLessThanOrEqual(1);
		const logAddOverflow = await page.locator(".gx-wr-pane").evaluate((pane) => {
			const edge = pane.getBoundingClientRect().right;
			return Math.max(...Array.from(pane.querySelectorAll(".gx-wr-add input, .gx-wr-add button")).map((element) => element.getBoundingClientRect().right - edge));
		});
		expect(logAddOverflow).toBeLessThanOrEqual(1);
		await page.getByRole("button", { name: "Charts", exact: true }).click();
		const donutOverflow = await page.locator(".gx-wr-donuts").evaluate((card) => {
			const edge = card.getBoundingClientRect().right;
			return Math.max(...Array.from(card.querySelectorAll(".gx-wr-donut, .gx-wr-donut-body svg, .gx-wr-donut li, .gx-wr-slice, .gx-wr-donut .gx-wr-ellipsis")).map((element) => element.getBoundingClientRect().right - edge));
		});
		expect(donutOverflow).toBeLessThanOrEqual(1);
		const kpiOverflow = await page.locator(".gx-wr-kpis").evaluate((card) => {
			const edge = card.getBoundingClientRect().right;
			return Math.max(...Array.from(card.querySelectorAll(".gx-wr-kpi, .gx-wr-kpi-label, .gx-wr-kpi-value")).map((element) => element.getBoundingClientRect().right - edge));
		});
		expect(kpiOverflow).toBeLessThanOrEqual(1);
		const timelineBounds = await page.locator(".gx-wr-chart").evaluate((card) => {
			const edge = card.getBoundingClientRect().right;
			const svg = card.querySelector("svg");
			const label = svg?.querySelector("text");
			if (!svg || !label) throw new Error("Missing timeline SVG label");
			return {
				overflow: Math.max(...Array.from(card.querySelectorAll("svg, ul, li, .gx-wr-ellipsis")).map((element) => element.getBoundingClientRect().right - edge)),
				svgWidth: svg.getBoundingClientRect().width,
				glyphHeight: label.getBoundingClientRect().height,
				glyphWidth: label.getBoundingClientRect().width,
				dateLabels: Array.from(svg.querySelectorAll("text[text-anchor='middle'], text[text-anchor='end']")).filter((text) => /[A-Za-z]/.test(text.textContent ?? "")).map((text) => ({ left: text.getBoundingClientRect().left, right: text.getBoundingClientRect().right })),
			};
		});
		expect(timelineBounds.overflow).toBeLessThanOrEqual(1);
		expect(timelineBounds.svgWidth).toBeGreaterThanOrEqual(120);
		expect(timelineBounds.glyphWidth / timelineBounds.glyphHeight).toBeGreaterThan(0.25);
		expect(timelineBounds.dateLabels).toHaveLength(3);
		for (let i = 1; i < timelineBounds.dateLabels.length; i++) expect(timelineBounds.dateLabels[i].left).toBeGreaterThan(timelineBounds.dateLabels[i - 1].right);
		for (const width of [320, 280, 240, 200]) {
			await page.setViewportSize({ width, height: 750 });
			const headBounds = await page.locator(".gx-wr-section-head").evaluate((head) => {
				const main = head.closest(".gx-wr-main");
				if (!main || head.children.length < 2) throw new Error("Missing room summary header");
				const edge = main.getBoundingClientRect().right;
				const first = head.children[0].getBoundingClientRect();
				const second = head.children[1].getBoundingClientRect();
				return {
					overflow: Math.max(first.right, second.right) - edge,
					overlap: Math.min(first.bottom, second.bottom) > Math.max(first.top, second.top) ? first.right - second.left : 0,
				};
			});
			expect(headBounds.overflow).toBeLessThanOrEqual(1);
			expect(headBounds.overlap).toBeLessThanOrEqual(1);
			const donuts = await page.locator(".gx-wr-donuts").evaluate((card) => {
				const bodies = Array.from(card.querySelectorAll(".gx-wr-donut-body"));
				return bodies.map((body) => {
					const svg = body.querySelector("svg");
					const legend = body.querySelector("ul");
					if (!svg || !legend) throw new Error("Missing donut or legend");
					const plot = svg.getBoundingClientRect();
					const labels = legend.getBoundingClientRect();
					return {
						overflow: Math.max(plot.right, labels.right) - body.getBoundingClientRect().right,
						legendWidth: labels.width,
						plotAspect: plot.width / plot.height,
					};
				});
			});
			for (const donut of donuts) {
				expect(donut.overflow).toBeLessThanOrEqual(1);
				expect(donut.legendWidth).toBeGreaterThanOrEqual(70);
				expect(donut.plotAspect).toBeCloseTo(1);
			}
			const plot = page.locator('.gx-wr-chart svg[aria-label="Updates per day"]');
			await page.waitForFunction(() => {
				const svg = document.querySelector('.gx-wr-chart svg[aria-label="Updates per day"]');
				if (!svg) return false;
				const width = Number(svg.getAttribute("viewBox")?.split(" ")[2]);
				return Math.abs(width - svg.getBoundingClientRect().width) < 1;
			});
			const dates = await plot.evaluate((svg) => {
				const svgRect = svg.getBoundingClientRect();
				return Array.from(svg.querySelectorAll("text"))
					.filter((node) => /[A-Za-z]/.test(node.textContent ?? ""))
					.map((node) => ({ left: node.getBoundingClientRect().left - svgRect.left, right: node.getBoundingClientRect().right - svgRect.left, width: svgRect.width }));
			});
			expect(dates.length).toBeGreaterThanOrEqual(2);
			for (const date of dates) {
				expect(date.left).toBeGreaterThanOrEqual(-1);
				expect(date.right).toBeLessThanOrEqual(date.width + 1);
			}
			for (let i = 1; i < dates.length; i++) expect(dates[i].left).toBeGreaterThan(dates[i - 1].right);
		}
		await page.setViewportSize({ width: 1120, height: 750 });
		await page.getByRole("button", { name: "Expand facets" }).click();
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.locator(".gx-wr-task-text").getByText(longTask, { exact: true }).waitFor();
		await ownerFacet.click();
		expect(await page.locator(".gx-wr-filter-chip .gx-wr-ellipsis").getAttribute("title")).toBe(longName);
		await page.getByRole("button", { name: "Clear owner filter" }).click();
		const taskBounds = await page.locator(".gx-wr-pane").evaluate((pane) => {
			const table = pane.querySelector(".gx-wr-table");
			const textCell = pane.querySelector(".gx-wr-task-text");
			const deleteBtn = pane.querySelector("tbody tr td:last-child button");
			const ownerCell = pane.querySelector("tbody tr td:nth-child(3)");
			const ownerBtn = ownerCell?.querySelector("button");
			const paneRect = pane.getBoundingClientRect();
			const range = document.createRange();
			if (textCell) range.selectNodeContents(textCell);
			return {
				tableOverflow: (table?.getBoundingClientRect().right ?? 0) - paneRect.right,
				deleteOverflow: (deleteBtn?.getBoundingClientRect().right ?? 0) - paneRect.right,
				lines: range.getClientRects().length,
				ownerOverflow: (ownerBtn?.getBoundingClientRect().right ?? 0) - (ownerCell?.getBoundingClientRect().right ?? 0),
				ownerLabel: ownerBtn?.getAttribute("aria-label"),
			};
		});
		expect(taskBounds.tableOverflow).toBeLessThanOrEqual(1);
		expect(taskBounds.deleteOverflow).toBeLessThanOrEqual(1);
		expect(taskBounds.lines).toBeGreaterThan(1);
		expect(taskBounds.ownerOverflow).toBeLessThanOrEqual(1);
		expect(taskBounds.ownerLabel).toBe(`Owner ${longName}`);
		for (const width of [480, 320, 280, 240, 200]) {
			await page.setViewportSize({ width, height: 750 });
			if (width === 320) {
				await page.getByRole("button", { name: "Collapse facets" }).click();
				await page.locator(".gx-wr-side").evaluate((aside) => Promise.all((aside.parentElement?.getAnimations() ?? []).map((animation) => animation.finished)));
			}
			const overflow = await page.locator(".gx-wr-pane").evaluate((pane) => {
				const table = pane.querySelector(".gx-wr-table");
				if (!table) throw new Error("Missing task table");
				return table.getBoundingClientRect().right - pane.getBoundingClientRect().right;
			});
			expect(overflow).toBeLessThanOrEqual(1);
			if (width <= 320) {
				const taskAddOverflow = await page.locator(".gx-wr-pane").evaluate((pane) => {
					const edge = pane.getBoundingClientRect().right;
					return Math.max(...Array.from(pane.querySelectorAll(".gx-wr-add input, .gx-wr-add button")).map((element) => element.getBoundingClientRect().right - edge));
				});
				expect(taskAddOverflow).toBeLessThanOrEqual(1);
			}
		}
		await page.setViewportSize({ width: 320, height: 750 });
		await page.locator(".gx-wr-head .gx-wr-filter").filter({ hasText: "Owner:" }).click();
		const ownerMenuBounds = await settledBounds(page, page.locator(".bp6-menu").filter({ hasText: longName }));
		if (!ownerMenuBounds) throw new Error("Missing owner menu");
		expect(ownerMenuBounds.x).toBeGreaterThanOrEqual(0);
		expect(ownerMenuBounds.x + ownerMenuBounds.width).toBeLessThanOrEqual(320);
		const ownerMenuContentOverflow = await page.locator(".gx-wr-owner-menu").evaluate((menu) => {
			const edge = menu.getBoundingClientRect().right;
			return Math.max(...Array.from(menu.querySelectorAll(".bp6-menu-item, .bp6-text-overflow-ellipsis")).map((element) => element.getBoundingClientRect().right - edge));
		});
		expect(ownerMenuContentOverflow).toBeLessThanOrEqual(1);
		await page.locator(".gx-wr-owner-menu").getByText(longName, { exact: true }).click();
		const ownerFilterOverflow = await page.locator(".gx-wr-filter-chip").evaluate((chip) => {
			const pane = chip.closest(".gx-wr-pane");
			if (!pane) throw new Error("Missing owner filter pane");
			return chip.getBoundingClientRect().right - pane.getBoundingClientRect().right;
		});
		expect(ownerFilterOverflow).toBeLessThanOrEqual(1);
		await page.getByRole("button", { name: "Clear owner filter" }).click();
		await page.getByRole("button", { name: `Owner ${longName}` }).click();
		const ownerPicker = page.locator(".gx-wr-members");
		await ownerPicker.waitFor();
		await ownerPicker.getByRole("combobox").waitFor();
		const ownerPickerBounds = await settledBounds(page, ownerPicker);
		if (!ownerPickerBounds) throw new Error("Missing owner picker");
		expect(ownerPickerBounds.x).toBeGreaterThanOrEqual(0);
		expect(ownerPickerBounds.x + ownerPickerBounds.width).toBeLessThanOrEqual(320);
		await ownerPicker.getByRole("combobox").fill("River");
		const candidate = page.getByRole("option", { name: /River Morgan/ });
		await settledBounds(page, candidate);
		const candidateBounds = await candidate.evaluate((option) => {
			const menu = option.closest(".gx-wr-directory-results")?.getBoundingClientRect();
			const name = option.querySelector(".bp6-fill")?.getBoundingClientRect();
			if (!menu || !name) throw new Error("Missing owner candidate option");
			return { left: menu.left, right: menu.right, nameWidth: name.width };
		});
		expect(candidateBounds.left).toBeGreaterThanOrEqual(0);
		expect(candidateBounds.right).toBeLessThanOrEqual(320);
		expect(candidateBounds.nameWidth).toBeGreaterThanOrEqual(60);
		await page.keyboard.press("Escape");
		await page.locator(".gx-wr-head .gx-wr-filter").filter({ hasText: "Status:" }).click();
		const statusMenuBounds = await settledBounds(page, page.getByRole("menu").filter({ hasText: "Monitoring" }));
		if (!statusMenuBounds) throw new Error("Missing status menu");
		expect(statusMenuBounds.x).toBeGreaterThanOrEqual(0);
		expect(statusMenuBounds.x + statusMenuBounds.width).toBeLessThanOrEqual(320);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Room actions" }).click();
		const actionsMenuBounds = await settledBounds(page, page.getByRole("menu").filter({ hasText: "Rename room" }));
		if (!actionsMenuBounds) throw new Error("Missing Room actions menu");
		expect(actionsMenuBounds.x).toBeGreaterThanOrEqual(0);
		expect(actionsMenuBounds.x + actionsMenuBounds.width).toBeLessThanOrEqual(320);
		await page.keyboard.press("Escape");
		await page.setViewportSize({ width: 1120, height: 750 });
		await page.getByRole("button", { name: "Expand facets" }).click();
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		expect(await page.locator(".gx-wr-object-text .gx-wr-ellipsis").getAttribute("title")).toBe(longObject);
		const objectText = page.locator(".gx-wr-object-text .gx-wr-faint");
		await objectText.waitFor();
		expect(await objectText.getAttribute("title")).toBe(longType);
		expect(await contrastOnSurface(objectText)).toBeGreaterThanOrEqual(4.5);
		expect(await contrastOnSurface(objectText, true)).toBeGreaterThanOrEqual(4.5);
		const objectBounds = await objectText.evaluate((element) => {
			const parent = element.parentElement;
			const row = element.closest("li");
			const pane = element.closest(".gx-wr-pane");
			const action = row?.querySelector("button");
			if (!parent || !row || !pane || !action) throw new Error("Missing object row structure");
			const range = document.createRange();
			range.selectNodeContents(element);
			return {
				textOverflow: range.getBoundingClientRect().right - parent.getBoundingClientRect().right,
				controlOverflow: action.getBoundingClientRect().right - pane.getBoundingClientRect().right,
			};
		});
		expect(objectBounds.textOverflow).toBeLessThanOrEqual(1);
		expect(objectBounds.controlOverflow).toBeLessThanOrEqual(1);
		await page.setViewportSize({ width: 320, height: 750 });
		await page.getByRole("button", { name: "Collapse facets" }).click();
		await page.locator(".gx-wr-side").evaluate((aside) => Promise.all((aside.parentElement?.getAnimations() ?? []).map((animation) => animation.finished)));
		const objectControlsOverflow = await page.locator(".gx-wr-pane").evaluate((pane) => {
			const edge = pane.getBoundingClientRect().right;
			return Math.max(...Array.from(pane.querySelectorAll(".gx-wr-add button, .gx-wr-add input")).map((element) => element.getBoundingClientRect().right - edge));
		});
		expect(objectControlsOverflow).toBeLessThanOrEqual(1);
		const objectBadge = await page.locator(".gx-wr-object .gx-wr-square").boundingBox();
		const objectAction = await page.locator(".gx-wr-object button").boundingBox();
		if (!objectBadge || !objectAction) throw new Error("Missing linked object controls");
		expect(objectBadge.width).toBe(26);
		expect(objectBadge.height).toBe(26);
		const badgeContrast = await page.locator(".gx-wr-object .gx-wr-square").evaluate((badge) => {
			const luminance = (color: string) => {
				const channels = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map((value) => {
					const normalized = value / 255;
					return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
				});
				return channels.reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
			};
			const background = luminance(getComputedStyle(badge).backgroundColor);
			const glyph = luminance(getComputedStyle(badge.querySelector(".gx-icon") as Element).fill);
			return (Math.max(background, glyph) + 0.05) / (Math.min(background, glyph) + 0.05);
		});
		expect(badgeContrast).toBeGreaterThanOrEqual(3);
		expect(objectAction.width).toBeGreaterThanOrEqual(24);
		expect(objectAction.x + objectAction.width).toBeLessThanOrEqual(320);
		await page.getByRole("button", { name: "Room members", exact: true }).click();
		const memberEditor = page.locator(".gx-wr-members");
		await memberEditor.waitFor();
		const memberBounds = await settledBounds(page, memberEditor);
		if (!memberBounds) throw new Error("Missing members editor");
		expect(memberBounds.x).toBeGreaterThanOrEqual(0);
		expect(memberBounds.x + memberBounds.width).toBeLessThanOrEqual(320);
		await memberEditor.getByText(longName, { exact: true }).waitFor();
		const memberContentOverflow = await memberEditor.evaluate((editor) => {
			const edge = editor.getBoundingClientRect().right;
			return Math.max(...Array.from(editor.querySelectorAll(".bp6-tag, input")).map((element) => element.getBoundingClientRect().right - edge));
		});
		expect(memberContentOverflow).toBeLessThanOrEqual(1);
		await memberEditor.getByRole("textbox", { name: "Add people or groups" }).fill("River");
		const memberCandidate = page.getByRole("option", { name: /River Morgan/ });
		await settledBounds(page, memberCandidate);
		const memberCandidateBounds = await memberCandidate.evaluate((option) => {
			const row = option.getBoundingClientRect();
			const name = option.querySelector(".bp6-fill")?.getBoundingClientRect();
			if (!name) throw new Error("Missing member candidate name");
			return { left: row.left, right: row.right, nameWidth: name.width };
		});
		expect(memberCandidateBounds.nameWidth).toBeGreaterThanOrEqual(60);
		expect(memberCandidateBounds.left).toBeGreaterThanOrEqual(0);
		expect(memberCandidateBounds.right).toBeLessThanOrEqual(320);
		await page.keyboard.press("Escape");
		await page.locator(".gx-wr-object-text").click();
		await memberEditor.waitFor({ state: "hidden" });
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		const dialogControlOverflow = await page.getByRole("dialog", { name: "New room" }).evaluate((dialog) => {
			const edge = dialog.getBoundingClientRect().right;
			return Math.max(...Array.from(dialog.querySelectorAll("input, button")).map((control) => control.getBoundingClientRect().right - edge));
		});
		expect(dialogControlOverflow).toBeLessThanOrEqual(1);
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("dialog", { name: "New room" }).waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Room actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Rename room", exact: true }).click();
		const renameControlOverflow = await page.getByRole("dialog", { name: "Rename room" }).evaluate((dialog) => {
			const edge = dialog.getBoundingClientRect().right;
			return Math.max(...Array.from(dialog.querySelectorAll("input, button")).map((control) => control.getBoundingClientRect().right - edge));
		});
		expect(renameControlOverflow).toBeLessThanOrEqual(1);
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("dialog", { name: "Rename room" }).waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Room actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete room", exact: true }).click();
		const deleteControlOverflow = await page.getByRole("alertdialog").evaluate((dialog) => {
			const edge = dialog.getBoundingClientRect().right;
			return Math.max(...Array.from(dialog.querySelectorAll("button")).map((button) => button.getBoundingClientRect().right - edge));
		});
		expect(deleteControlOverflow).toBeLessThanOrEqual(1);
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("alertdialog").waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 1120, height: 750 });
		await page.getByRole("button", { name: "Expand facets" }).click();
		if (process.env.FOSSANTIR_WARROOM_DETAIL_SHOTS) {
			for (const label of ["Tasks", "Charts", "Log", "Objects"]) {
				await page.getByRole("button", { name: label, exact: true }).click();
				await page.screenshot({ path: `${process.env.FOSSANTIR_WARROOM_DETAIL_SHOTS}/${label.toLowerCase()}.png` });
			}
			await page.getByRole("button", { name: "Room members", exact: true }).click();
			await page.screenshot({ path: `${process.env.FOSSANTIR_WARROOM_DETAIL_SHOTS}/members.png` });
			await page.keyboard.press("Escape");
			await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
			await page.screenshot({ path: `${process.env.FOSSANTIR_WARROOM_DETAIL_SHOTS}/new-room.png` });
		}
	} finally {
		await browser?.close();
		if (priorProduct !== "gotham") await setProduct(priorProduct);
	}
});
