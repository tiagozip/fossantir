import { expect, test } from "bun:test";
import { chromium } from "playwright";

const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();

const root = `${import.meta.dir}/../..`;
const title = "CivilianCaseRecord".repeat(15);
const stage = "FacilitiesReview".repeat(12);
const typeName = "CivilianRecordType".repeat(15);
const reviewer = { id: "civilian-reviewer", username: "civilian.reviewer.administrative.records.regional.office", displayName: "Civilian Facilities Records Reviewer", email: "civilian@example.test", initials: "CR" };
const baseCard = { id: "4321", type: "case", pk: "one", title, stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2026-11-30T12:00:00Z", log: [{ at: "2026-11-30T12:00:00Z", text: "Case created" }] };
const faces = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
] as const;
const mountedBuild = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-detail-mounted.tsx`], target: "browser" });
const mountedScript = await mountedBuild.outputs.find((item) => item.path.endsWith(".js"))?.text() ?? "";
const mountedEmittedCss = await mountedBuild.outputs.find((item) => item.path.endsWith(".css"))?.text() ?? "";
const mountedFontCss = faces.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};font-display:swap;src:url(/fonts/${hash}.woff2) format("woff2")}`).join("");
const mountedBlueprint = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
const mountedStyle = `${mountedFontCss}${mountedBlueprint}${css}${mountedEmittedCss}`;

const tabsBuild = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-detail-tabs.tsx`], target: "browser" });
const tabsJs = await tabsBuild.outputs.find((item) => item.path.endsWith(".js"))?.text() ?? "";

const startMountedWorkbench = (cards = [baseCard]) =>
	Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		const font = faces.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (path === "/app.js") return new Response(mountedScript, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(mountedStyle, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/users") return Response.json({ data: [reviewer] });
		if (path === "/gotham/api/v1/boards") return Response.json({ data: [{ id: "civilian-board", name: "Investigations collection", cards }] });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: typeName, properties: { longReferenceKey: { displayName: "CivilianPropertyName".repeat(5), dataType: { type: "string" } } } }] });
		if (path.endsWith("/objects/case")) return Response.json({ data: [{ __apiName: "case", __primaryKey: "three", name: title }] });
		if (path.endsWith("/objects/case/one")) return Response.json({ __apiName: "case", __primaryKey: "one", longReferenceKey: "CivilianValueToken".repeat(12) });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: ["Intake", stage] } });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "relatedCases", displayName: "RelatedCaseRecords".repeat(10) }] });
		if (path.endsWith("/objects/case/one/links/relatedCases")) return Response.json({ data: [{ __apiName: "case", __primaryKey: "two", __title: title }] });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });

test("actual Workbench detail keeps long civilian content inside the compact pane", async () => {
	expect(mountedBuild.success).toBe(true);
	const server = startMountedWorkbench();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench`);
		expect(await page.evaluate(async () => {
			const loaded = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 13px source-sans-pro`)));
			return loaded.every((set) => set.some((face) => face.status === "loaded"));
		})).toBe(true);
		for (const label of [page.locator(".gx-wb-card .gx-wb-name").first(), page.locator(".gx-wb-card .gx-wb-mark").first()]) {
			expect(await label.getAttribute("title")).toBe(await label.textContent());
			expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		}
		await page.locator(".gx-wb-card").first().click();
		const panel = page.getByRole("complementary", { name: "Card details" });
		for (const selector of [".gx-wb-panel-bar", ".gx-wb-entity", ".gx-wb-tabs", ".gx-wb-moveto", ".gx-wb-tiles"]) {
			expect(await panel.locator(selector).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		}
		expect(await panel.locator(".gx-wb-tiles").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(37, 42, 49)");
		expect(await panel.locator(".gx-wb-tiles").evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");
		expect(await panel.locator(".gx-wb-tiles-wrap").evaluate((el) => getComputedStyle(el).backgroundImage)).toBe("none");
		expect(await panel.locator(".gx-wb-tile-row").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(56, 62, 71)");
		const requirements = panel.getByText("Requirements", { exact: true });
		expect(await requirements.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(246, 247, 249)");
		expect(await panel.locator(".gx-wb-section").evaluate((el) => getComputedStyle(el).textTransform)).toBe("none");
		expect(await panel.locator(".gx-wb-moveto + .gx-wb-req-head").evaluate((el) => el.getBoundingClientRect().height)).toBe(33);
		const step = panel.getByRole("button", { name: "Link a source object", exact: true });
		const marker = step.locator(".gx-wb-dot");
		const initialBounds = await step.boundingBox();
		expect(await step.locator("..").evaluate((el) => getComputedStyle(el, "::before").content)).toBe("none");
		expect(await step.getAttribute("aria-pressed")).toBe("false");
		expect(await marker.evaluate((el) => getComputedStyle(el, "::after").content)).toBe("none");
		await step.click();
		expect(await step.getAttribute("aria-pressed")).toBe("true");
		expect(await marker.evaluate((el) => getComputedStyle(el, "::after").backgroundColor)).toBe("rgb(114, 202, 155)");
		expect(await step.boundingBox()).toEqual(initialBounds);
		await step.click();
		expect(await step.getAttribute("aria-pressed")).toBe("false");
		expect(await marker.evaluate((el) => getComputedStyle(el, "::after").content)).toBe("none");
		const assignedLabel = panel.locator(".gx-wb-tile-row > .gx-wb-sub");
		expect(await assignedLabel.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("nowrap");
		expect(await assignedLabel.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(20);
		expect(await panel.locator(".gx-wb-assignee .bp6-input").evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(70);
		await panel.getByRole("button", { name: "Move card", exact: true }).click();
		const moveMenuItem = page.getByRole("menuitem", { name: `Move to ${stage}`, exact: true });
		await moveMenuItem.waitFor();
		expect(await moveMenuItem.locator(".bp6-fill").textContent()).toBe(`Move to ${stage}`);
		expect(await moveMenuItem.locator(".bp6-fill").evaluate((el) => el.getBoundingClientRect().width)).toBeLessThanOrEqual(240);
		expect(await moveMenuItem.locator(".bp6-fill").evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
		expect(await moveMenuItem.locator("xpath=..").evaluate((el) => el.closest(".bp6-menu")?.getBoundingClientRect().right)).toBeLessThanOrEqual(320);
		await moveMenuItem.focus();
		await page.keyboard.press("Escape");
		await moveMenuItem.waitFor({ state: "hidden" });
		await panel.getByRole("tab", { name: "Profile", exact: true }).click();
		await panel.locator(".gx-props dd").first().waitFor();
		expect(await panel.locator(".gx-wb-panel-scroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(await panel.locator(".gx-props dt").first().evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
		await panel.getByRole("tab", { name: "Links", exact: true }).click();
		await panel.locator(".gx-wb-links .gx-wb-req").waitFor();
		const linkHeading = panel.locator(".gx-wb-links .gx-wb-req-head > span").first();
		const linkTitle = panel.locator(".gx-wb-links .gx-wb-link-row .gx-wb-req .bp6-button-text > span").first();
		for (const label of [linkHeading, linkTitle]) {
			expect(await label.getAttribute("title")).toBe(await label.textContent());
			expect((await label.getAttribute("title"))?.length).toBeGreaterThan(150);
			expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		}
		expect(await panel.locator(".gx-wb-panel-scroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		const footer = panel.locator(".gx-wb-foot");
		expect(await footer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(await footer.locator(".gx-wb-sub").textContent()).toContain(stage);
		expect(await footer.locator(".gx-wb-sub").evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(40);
		const footerAction = footer.getByRole("button", { name: `Move to ${stage} now` });
		expect(await footerAction.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(await footer.evaluate((el) => el.getBoundingClientRect().right));
		expect(await footerAction.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(280);
		expect(await footerAction.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(45, 114, 210)");
		expect(await footerAction.locator(".bp6-button-text").textContent()).toBe(`Move to ${stage} now`);
		expect(await footerAction.locator(".bp6-button-text").evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
		await panel.getByRole("button", { name: "Show activity" }).click();
		await panel.getByText("Case created", { exact: true }).waitFor();
		expect(await panel.locator(".gx-wb-log").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
	} finally {
		await browser.close();
		await server.stop(true);
	}
});

test("actual Workbench list view, linked filter and add-card search stay within compact bounds", async () => {
	const server = startMountedWorkbench();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench`);
		await page.locator(".gx-wb-card").first().waitFor();
		await page.getByRole("button", { name: "List view" }).click();
		const list = page.locator(".gx-wb-list");
		const titleCell = list.locator("tbody td").first();
		expect(await titleCell.innerText()).toContain(title);
		expect(await list.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await list.evaluate((el) => el.clientWidth));
		await list.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
		const created = list.locator("tbody td").last();
		const listBox = await list.boundingBox();
		const createdBox = await created.boundingBox();
		if (!listBox || !createdBox) throw new Error("List metadata must remain visible after scrolling");
		expect(createdBox.x).toBeGreaterThanOrEqual(listBox.x);
		expect(createdBox.x + createdBox.width).toBeLessThanOrEqual(listBox.x + listBox.width + 1);
		await page.getByRole("button", { name: "Board view" }).click();
		await page.locator(".gx-wb-card").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Filter to linked objects", exact: true }).click();
		const linkedChip = page.locator(".gx-wb-linkchip");
		await linkedChip.waitFor();
		await linkedChip.scrollIntoViewIfNeeded();
		expect(await linkedChip.textContent()).toContain(title);
		expect(await linkedChip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		const chipBox = await linkedChip.boundingBox();
		const clearFilter = linkedChip.getByRole("button", { name: "Clear linked filter" });
		const clearBox = await clearFilter.boundingBox();
		if (!chipBox || !clearBox) throw new Error("Linked filter and its clear action must be visible");
		expect(chipBox.width).toBe(220);
		expect(clearBox.width).toBe(24);
		expect(clearBox.x).toBeGreaterThanOrEqual(chipBox.x);
		expect(clearBox.x + clearBox.width).toBeLessThanOrEqual(chipBox.x + chipBox.width);
		await clearFilter.click();
		await linkedChip.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-wb-card").count()).toBe(1);
		await page.getByRole("button", { name: "Add card", exact: true }).click();
		await page.getByRole("combobox", { name: "Search objects to add" }).fill("Civilian");
		const result = page.getByRole("option").filter({ hasText: title });
		await result.waitFor();
		const menu = page.getByRole("listbox");
		expect(await menu.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(320);
		expect(await menu.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(await result.locator(".bp6-fill").textContent()).toBe(title);
		expect(await result.locator(".bp6-menu-item-label").textContent()).toBe(typeName);
		expect(await result.locator(".bp6-menu-item-label").evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
		expect(await result.locator(".bp6-menu-item-icon svg").evaluate((el) => el.getBoundingClientRect().width)).toBe(16);
		await result.click();
		await menu.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-wb-card").count()).toBe(2);
	} finally {
		await browser.close();
		await server.stop(true);
	}
});

test("actual Workbench assignee suggestions stay within viewport", async () => {
	const server = startMountedWorkbench();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1504, height: 640 } });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench`);
		await page.locator(".gx-wb-card").first().click();
		const panel = page.getByRole("complementary", { name: "Card details" });
		for (const width of [1504, 320]) {
			await page.setViewportSize({ width, height: 640 });
			const assignee = panel.getByRole("combobox", { name: "Assigned to" });
			await assignee.fill("Civilian");
			const person = page.getByRole("option").filter({ hasText: reviewer.displayName });
			await person.waitFor();
			const suggestion = page.locator(".gx-wb-assignee-results");
			const bounds = await suggestion.boundingBox();
			if (!bounds) throw new Error("Assignee suggestions must be visible");
			expect(bounds.x).toBeGreaterThanOrEqual(0);
			expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
			expect(await suggestion.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
			expect(await person.locator(".bp6-fill").evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(40);
			expect(await person.locator(".bp6-fill").textContent()).toBe(reviewer.displayName);
			expect(await person.locator(".bp6-menu-item-label").textContent()).toBe(reviewer.username);
			await assignee.press("Escape");
			await person.waitFor({ state: "hidden" });
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
});

test("actual Workbench stage and context submenus stay within viewport", async () => {
	const server = startMountedWorkbench([baseCard, { ...baseCard, id: "4328", pk: "three" }]);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1504, height: 640 } });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench`);
		await page.locator(".gx-wb-card").first().waitFor();
		for (const width of [1504, 320]) {
			await page.setViewportSize({ width, height: 640 });
			await page.getByRole("button", { name: "Intake options", exact: true }).click();
			const moveAll = page.getByRole("menuitem", { name: /^Move all 2 cards to/ });
			await moveAll.waitFor();
			await moveAll.hover();
			const destination = page.getByRole("menuitem", { name: stage, exact: true });
			await destination.waitFor();
			expect(await destination.locator(".bp6-fill").textContent()).toBe(stage);
			expect(await destination.locator(".bp6-fill").evaluate((el) => el.getBoundingClientRect().width)).toBeLessThanOrEqual(240);
			const menuBounds = await destination.evaluate((el) => {
				const menu = el.closest(".bp6-menu");
				if (!menu) throw new Error("Destination must belong to a menu");
				const { left, right, width } = menu.getBoundingClientRect();
				return { left, right, width };
			});
			expect(menuBounds.width).toBeLessThanOrEqual(264);
			expect(menuBounds.left).toBeGreaterThanOrEqual(0);
			expect(menuBounds.right).toBeLessThanOrEqual(width);
			await destination.focus();
			await page.keyboard.press("Escape");
			await destination.waitFor({ state: "hidden" });
			await moveAll.locator(".bp6-menu-item").first().focus();
			await page.keyboard.press("Escape");
			await moveAll.waitFor({ state: "hidden" });
			await page.locator(".gx-wb-card").first().click({ button: "right" });
			const moveTo = page.getByRole("menuitem", { name: /^Move to(?:\s|$)/ });
			await moveTo.hover();
			await destination.waitFor();
			const contextBounds = await destination.evaluate((el) => {
				const menu = el.closest(".bp6-menu");
				if (!menu) throw new Error("Destination must belong to a context submenu");
				const { left, right, width } = menu.getBoundingClientRect();
				return { left, right, width };
			});
			expect(contextBounds.width).toBeLessThanOrEqual(264);
			expect(contextBounds.left).toBeGreaterThanOrEqual(0);
			expect(contextBounds.right).toBeLessThanOrEqual(width);
			await destination.focus();
			await page.keyboard.press("Escape");
			await destination.waitFor({ state: "hidden" });
			await moveTo.locator(".bp6-menu-item").first().focus();
			await page.keyboard.press("Escape");
			await moveTo.waitFor({ state: "hidden" });
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
});

const rule = (selector: string) => {
	const start = css.indexOf(selector);
	expect(start).toBeGreaterThanOrEqual(0);
	const end = css.indexOf("}", start);
	return css.slice(start, end + 1);
};

test("Workbench cards use the compact square object treatment from the public reference", () => {
	const card = rule("html.bp6-dark body.bp6-dark .gx-wb-card {");
	expect(card).toContain("border-radius: 2px");
	expect(card).toContain("background: #2f343c");
	const icon = rule("html.bp6-dark body.bp6-dark .gx-wb-cardicon {");
	expect(icon).toContain("margin-top: 2px");
	expect(icon).toContain("border-radius: 2px");
	const title = rule("html.bp6-dark body.bp6-dark .gx-wb-card-title {");
	expect(title).toContain("font-size: 13px");
	const incomplete = rule("html.bp6-dark body.bp6-dark .gx-wb-pips span:not(.gx-on) {");
	expect(incomplete).toContain("background: #404854");
	expect(incomplete).toContain("box-shadow: inset 0 0 0 1px #8c9198");
	const completed = rule("html.bp6-dark body.bp6-dark .gx-wb-pips span.gx-on {");
	expect(completed).toContain("background: #72ca9b");
	const mark = rule("html.bp6-dark body.bp6-dark .gx-wb-mark {");
	expect(mark).toContain("left: 54px");
	expect(mark).toContain("right: 8px");
	expect(mark).toContain("bottom: 4px");
	expect(mark).toContain("text-overflow: ellipsis");
	expect(css).not.toContain("html.bp6-dark body.bp6-dark .gx-wb-card::after");
});

test("Workbench neutral cards retain a separate perimeter and accent without changing LogX cards", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ deviceScaleFactor: 1.5 });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${mountedBlueprint}${css}</style></head><body class="bp6-dark"><div class="gx-wb"><button class="bp6-button bp6-minimal gx-wb-card">Permit review</button><button class="bp6-button bp6-minimal gx-wb-card gx-on">Selected permit</button></div><div class="gx-wb gx-lx"><button class="bp6-button bp6-minimal gx-wb-card">Delivery review</button></div></body></html>`);
		const styleOf = (title: string) => page.getByRole("button", { name: title, exact: true }).evaluate((el) => {
			const style = getComputedStyle(el);
			return { edge: style.borderLeftColor, edgeWidth: style.borderLeftWidth, image: style.backgroundImage, shadow: style.boxShadow };
		});
		const neutral = await styleOf("Permit review");
		expect(neutral.edgeWidth).toBe("0px");
		expect(neutral.image).toContain("rgb(85, 89, 93) 0.666667px");
		expect(neutral.image).toContain("rgb(95, 107, 124) 4px");
		expect(neutral.shadow).toBe("none");
		const selected = await styleOf("Selected permit");
		expect(selected.edge).toBe("rgb(138, 187, 255)");
		expect(selected.shadow).not.toContain("rgb(95, 107, 124)");
		const logx = await styleOf("Delivery review");
		expect(logx.edge).toBe("rgb(95, 107, 124)");
		expect(logx.shadow).not.toContain("rgb(95, 107, 124)");
		const card = page.getByRole("button", { name: "Permit review", exact: true });
		const inset = () => card.evaluate((el) => {
			const style = getComputedStyle(el);
			return Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft);
		});
		expect(await inset()).toBe(14);
		await card.hover();
		expect((await styleOf("Permit review")).image).toBe(neutral.image);
		await page.mouse.move(1200, 700);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const forced = await styleOf("Permit review");
			expect(forced.edgeWidth).toBe("1px");
			expect(forced.image).toBe("none");
			expect(await inset()).toBe(14);
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect((await styleOf("Permit review")).image).toBe(neutral.image);
	} finally {
		await browser.close();
	}
});

test("Workbench checklist rows keep their neutral fill beside the source card", () => {
	const row = rule("html.bp6-dark body.bp6-dark .gx-wb-req {");
	expect(row).toContain("background: #2f343c");
	const dot = rule("html.bp6-dark body.bp6-dark .gx-wb-dot {");
	expect(dot).toContain("background: #2f343c");
	const separator = rule("html.bp6-dark body.bp6-dark .gx-wb-reqs li {");
	expect(separator).toContain("border-top: 2px solid #252a31");
	const on = rule("html.bp6-dark body.bp6-dark .gx-wb-req.gx-on .gx-wb-dot {");
	expect(on).toContain("border-color: transparent");
	expect(on).toContain("box-shadow: none");
	const completed = rule("html.bp6-dark body.bp6-dark .gx-wb-req.gx-on .gx-wb-dot::after {");
	expect(completed).toContain("background: #72ca9b");
	expect(completed).toContain("top: 8px");
	expect(completed).toContain("transform: skewX(-30deg)");
	const log = rule("html.bp6-dark body.bp6-dark .gx-wb-log li {");
	expect(log).toContain("background: #383e47");
	const entity = rule("html.bp6-dark body.bp6-dark .gx-wb-entity {");
	expect(entity).toContain("background: #1c2127");
	const panelBar = rule("html.bp6-dark body.bp6-dark .gx-wb-panel-bar {");
	expect(panelBar).toContain("background: #404854");
	const section = rule("html.bp6-dark body.bp6-dark .gx-wb-section {");
	expect(section).toContain("background: #252a31");
});

test("Workbench completion marks remain visible in forced colors", async () => {
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const browser = await chromium.launch();
	try {
		const normal = await browser.newPage();
		await normal.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${css}</style></head><body class="bp6-dark"><div class="gx-wb"><div class="gx-wb-tile-row"><span class="gx-wb-assignee"><div class="bp6-input-group"><input class="bp6-input" aria-label="Assigned to" /></div></span></div></div></body></html>`);
		await normal.keyboard.press("Tab");
		expect(await normal.locator(".gx-wb-assignee .bp6-input").evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
		await normal.close();

		const page = await browser.newPage({ forcedColors: "active" });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${css}</style></head><body class="bp6-dark"><div class="gx-wb"><div class="gx-wb-tile-row"><span class="gx-wb-assignee"><div class="bp6-input-group"><input class="bp6-input" aria-label="Assigned to" /></div></span></div><span class="gx-wb-pips"><span class="gx-on"></span><span></span></span><ol class="gx-wb-reqs"><li><button class="gx-wb-req gx-on" aria-pressed="true"><span class="gx-wb-dot"></span>Verify details</button></li><li><button class="gx-wb-req" aria-pressed="false"><span class="gx-wb-dot"></span>Get approval</button></li></ol></div></body></html>`);
		const checked = page.getByRole("button", { pressed: true }).locator(".gx-wb-dot");
		const unchecked = page.getByRole("button", { pressed: false }).locator(".gx-wb-dot");
		const colors = await checked.evaluate((el) => ({ base: getComputedStyle(el).backgroundColor, mark: getComputedStyle(el, "::after").backgroundColor }));
		expect(colors.mark).not.toBe(colors.base);
		expect(await unchecked.evaluate((el) => getComputedStyle(el).borderTopColor)).not.toBe(colors.base);
		const pipColors = await page.locator(".gx-wb-pips").evaluate((el) => {
			const [done, todo] = el.querySelectorAll("span");
			return { doneBg: getComputedStyle(done).backgroundColor, todoBg: getComputedStyle(todo).backgroundColor, todoBorder: getComputedStyle(todo).borderTopWidth };
		});
		expect(pipColors.doneBg).not.toBe(pipColors.todoBg);
		expect(pipColors.todoBorder).not.toBe("0px");
		await page.keyboard.press("Tab");
		expect(await page.locator(".gx-wb-assignee .bp6-input").evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
	} finally {
		await browser.close();
	}
});

test("Workbench checklist rows and priority groups keep keyboard focus rings inside scrollports", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 650, height: 300 } });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${mountedBlueprint}${css}</style></head><body class="bp6-dark" style="margin:0"><div class="gx-wb" style="display:flex;height:300px"><div class="gx-wb-col"><div class="gx-wb-col-scroll"><div class="gx-wb-group"><button class="bp6-button bp6-minimal gx-wb-group-head"><span class="bp6-button-text"><span class="gx-wb-group-label">Priority 1</span></span></button></div></div></div><aside class="gx-wb-panel" style="width:320px"><div class="gx-wb-panel-scroll"><ol class="gx-wb-reqs"><li><button class="bp6-button bp6-minimal gx-wb-req"><span class="gx-wb-dot"></span><span>Step 1</span></button></li><li><button class="bp6-button bp6-minimal gx-wb-req"><span class="gx-wb-dot"></span><span>Step 2</span></button></li></ol></div></aside></div></body></html>`);
		for (const selector of [".gx-wb-group-head", ".gx-wb-req"]) {
			await page.keyboard.press("Tab");
			const focus = await page.locator(selector).first().evaluate((el) => {
				const style = getComputedStyle(el);
				return { focused: el.matches(":focus-visible"), style: style.outlineStyle, outerEdge: Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset) };
			});
			expect(focus.focused).toBe(true);
			expect(focus.style).toBe("solid");
			expect(focus.outerEdge).toBeLessThanOrEqual(0);
		}
	} finally {
		await browser.close();
	}
});

test("Workbench detail tiles and assignee controls contain long labels in narrow panes", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 440, height: 240 } });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><aside class="gx-wb-panel" style="width:320px"><div class="gx-wb-tiles-wrap"><div class="gx-wb-tiles"><div class="gx-wb-tile"><span class="gx-wb-entity-text"><b>Civilian long title that must stay inside the tile without clipping the panel edge</b><span class="gx-wb-sub">Linked object</span></span></div><div class="gx-wb-tile"><span class="gx-wb-entity-text"><b>2026-11-30</b><span class="gx-wb-sub">Created</span></span></div><div class="gx-wb-tile-row"><span class="gx-wb-sub">Assigned to</span><span class="gx-wb-assignee"><input class="bp6-input" value="Civilian analyst with a very long display name" /></span></div></div></div></aside></body></html>`);
		const panel = page.locator(".gx-wb-panel");
		const title = page.locator(".gx-wb-tile b").first();
		const assignee = page.locator(".gx-wb-assignee .bp6-input");
		const panelBox = await panel.boundingBox();
		const titleBox = await title.boundingBox();
		const assigneeBox = await assignee.boundingBox();
		if (!panelBox || !titleBox || !assigneeBox) throw new Error("Workbench tile fixtures must be visible");
		expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width);
		expect(assigneeBox.x + assigneeBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width);
		expect(await title.evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
		expect(await page.locator(".gx-wb-tiles").evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await page.locator(".gx-wb-tiles").evaluate((element) => element.clientWidth));
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><aside class="gx-wb-panel" style="width:320px"><ol class="gx-wb-log"><li><span class="gx-wb-log-text"><span class="gx-avatar" style="width:16px;height:16px">CA</span><b>Civilian analyst with a very long display name</b>Assigned to Civilian reviewer with an equally long display name and case note</span><span class="gx-wb-sub">2026-11-30</span></li></ol></aside></body></html>`);
		const log = page.locator(".gx-wb-log li");
		expect(await log.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await log.evaluate((element) => element.clientWidth));
		expect(await log.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(56, 62, 71)");
		const author = "CivilianReviewer".repeat(12);
		await log.locator("b").evaluate((element, value) => { element.textContent = value; }, author);
		expect(await log.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await log.evaluate((element) => element.clientWidth));
		expect(await log.locator("b").textContent()).toBe(author);
		expect(await log.locator(".gx-avatar").evaluate((element) => element.getBoundingClientRect().width)).toBe(16);
	} finally {
		await browser.close();
	}
});

test("Workbench read-only assignee labels stay inside the metadata row", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
		const name = "CivilianRecordsReviewer".repeat(20);
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${mountedBlueprint}${css}</style></head><body class="bp6-dark"><aside class="gx-wb-panel"><div class="gx-wb-tiles-wrap"><div class="gx-wb-tiles"><div class="gx-wb-tile-row"><button class="bp6-button bp6-minimal gx-wb-pick">Priority 1</button><span class="gx-toolbar-spacer"></span><span class="gx-wb-sub">Assigned to</span><b>${name}</b></div></div></div></aside></body></html>`);
		const row = page.locator(".gx-wb-tile-row");
		expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(await row.locator(":scope > b").textContent()).toBe(name);
		expect(await row.locator(":scope > b").evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
	} finally {
		await browser.close();
	}
});

test("Workbench priority-group heading keeps the label and count inside its column", async () => {
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 120 } });
		const label = "Assigned to Civilian reviewer with an exceptionally long directory display name";
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${css}</style></head><body class="bp6-dark"><div class="gx-wb"><div class="gx-wb-col"><button class="bp6-button bp6-minimal gx-wb-group-head"><span class="bp6-button-text"><svg class="gx-icon" width="16" height="16"></svg><span class="gx-wb-group-label">${label}</span><span class="bp6-tag bp6-minimal bp6-round gx-wb-tag">3</span></span></button></div></div></body></html>`);
		const heading = page.getByRole("button", { name: `${label} 3` });
		expect(await heading.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await heading.evaluate((element) => element.clientWidth));
		expect(await heading.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(28, 33, 39)");
		await heading.hover();
		expect(await heading.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe("rgb(28, 33, 39)");
		const tag = heading.locator(".gx-wb-tag");
		expect(await tag.evaluate((element) => element.getBoundingClientRect().right)).toBeLessThanOrEqual(await heading.evaluate((element) => element.getBoundingClientRect().right));
		expect(await heading.locator(".gx-wb-group-label").evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
		expect(await heading.locator("svg").evaluate((element) => element.getBoundingClientRect().width)).toBe(16);
	} finally {
		await browser.close();
	}
});

test("Workbench card identity contains long unbroken civilian titles", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
		const longTitle = "CivilianCaseRecord".repeat(15);
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><aside class="gx-wb-panel"><div class="gx-wb-entity"><span class="gx-wb-cardicon" style="width:36px;height:36px"></span><span class="gx-wb-entity-text"><span><span class="gx-wb-id">#4321</span> / <b>${longTitle}</b></span><span class="gx-wb-sub">Civilian case record</span></span><button class="gx-wb-icon" aria-label="More actions">...</button></div></aside></body></html>`);
		const row = page.locator(".gx-wb-entity");
		expect(await row.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await row.evaluate((element) => element.clientWidth));
		const button = page.getByRole("button", { name: "More actions" });
		const rowBox = await row.boundingBox();
		const actionBox = await button.boundingBox();
		if (!rowBox || !actionBox) throw new Error("Workbench identity fixtures must be visible");
		expect(actionBox.x + actionBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
		expect(await row.locator("b").textContent()).toBe(longTitle);
		expect(await row.locator(".gx-wb-entity-text > span").first().evaluate((element) => getComputedStyle(element).textOverflow)).toBe("ellipsis");
	} finally {
		await browser.close();
	}
});

test("Workbench Links rows contain long unbroken titles and keep the count visible", async () => {
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
		const title = `RecordsRequest${"0123456789".repeat(9)}`;
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${css}</style></head><body class="bp6-dark"><aside class="gx-wb-panel"><div class="gx-wb-panel-scroll"><div class="gx-wb-links"><div><div class="gx-wb-req-head"><span>${title}</span><span class="bp6-tag gx-wb-tag">1</span></div><button class="bp6-button bp6-minimal gx-wb-req"><span class="bp6-button-text"><svg width="16" height="16"></svg><span>${title}</span></span></button></div></div></div></aside></body></html>`);
		const scroller = page.locator(".gx-wb-panel-scroll");
		const count = page.locator(".gx-wb-tag");
		const row = page.getByRole("button", { name: title });
		expect(await scroller.evaluate((element) => element.scrollWidth)).toBe(await scroller.evaluate((element) => element.clientWidth));
		const right = await scroller.evaluate((element) => element.getBoundingClientRect().right);
		expect(await count.evaluate((element) => element.getBoundingClientRect().right)).toBeLessThan(right);
		expect(await row.locator("svg").evaluate((element) => element.getBoundingClientRect().width)).toBe(16);
		for (const label of [page.locator(".gx-wb-req-head > span").first(), row.locator(".bp6-button-text > span")]) {
			const { client, scroll, overflow } = await label.evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth, overflow: getComputedStyle(element).textOverflow }));
			expect(scroll).toBeGreaterThan(client);
			expect(overflow).toBe("ellipsis");
		}
	} finally {
		await browser.close();
	}
});

test("Workbench card details contain long civilian object labels", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 400, height: 200 } });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-wb"><button class="gx-wb-card" style="width:300px"><span class="gx-wb-cardicon" style="width:30px;height:30px"></span><span class="gx-wb-card-body"><span class="gx-wb-card-title"><span class="gx-wb-id">#4321</span><span class="gx-wb-slash">/</span><span class="gx-wb-name">Routine facilities inspection</span></span></span><span class="gx-wb-mark">Civilian investigation record with an intentionally long object type</span></button></div></body></html>`);
		const card = page.locator(".gx-wb-card");
		const mark = page.locator(".gx-wb-mark");
		const icon = page.locator(".gx-wb-cardicon");
		const widths = await mark.evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth, overflow: getComputedStyle(element).textOverflow }));
		expect(widths.scroll).toBeGreaterThan(widths.client);
		expect(widths.overflow).toBe("ellipsis");
		expect(await card.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await card.evaluate((element) => element.clientWidth));
		expect(await icon.evaluate((element) => getComputedStyle(element).borderRadius)).toBe("2px");
		await page.mouse.move(399, 199);
		await page.waitForFunction(() => getComputedStyle(document.querySelector(".gx-wb-card") as Element).backgroundColor === "rgb(47, 52, 60)");
		expect(await card.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(47, 52, 60)");
		expect(await card.evaluate((element) => getComputedStyle(element).borderTopColor)).toBe("rgb(85, 89, 93)");
		await card.hover();
		expect(await card.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain("rgb(95, 107, 124) 4px");
		await page.mouse.move(399, 199);
		await card.evaluate((element) => {
			(element as HTMLElement).style.transition = "none";
			element.classList.add("gx-on");
		});
		expect(await card.evaluate((element) => getComputedStyle(element).backgroundImage)).toBe("linear-gradient(90deg, rgb(50, 71, 90), rgb(54, 75, 90) 50%, rgb(64, 88, 91))");
		expect(await card.evaluate((element) => getComputedStyle(element).borderTopColor)).toBe("rgb(138, 187, 255)");
		await page.locator(".gx-wb").evaluate((element) => element.classList.add("gx-lx"));
		expect(await card.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(43, 59, 83)");
		expect(await card.evaluate((element) => getComputedStyle(element).backgroundImage)).toBe("none");
		await card.evaluate((element) => element.classList.remove("gx-on"));
		expect(await card.evaluate((element) => getComputedStyle(element).borderTopColor)).toBe("rgb(60, 65, 74)");
	} finally {
		await browser.close();
	}
});

test("Workbench detail tabs keep every tab and the activity button inside a 316px pane", async () => {
	expect(tabsBuild.success).toBe(true);
	if (!tabsJs) throw new Error("Missing Workbench tabs build output");
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/tabs.js") return new Response(tabsJs, { headers: { "content-type": "application/javascript" } });
		if (path === "/tabs.css") return new Response(`${mountedBlueprint}${css}`, { headers: { "content-type": "text/css" } });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/tabs.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/tabs.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	try {
		const browser = await chromium.launch();
		try {
		const page = await browser.newPage({ viewport: { width: 316, height: 240 } });
		await page.goto(`http://localhost:${server.port}/`);
		await page.locator(".gx-wb-tabs .bp6-tab").first().waitFor();
		const header = page.locator(".gx-wb-panel-bar");
		expect(await header.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
		const move = header.getByRole("button", { name: "Move card" });
		await move.click();
		await page.getByRole("menuitem", { name: "Move to Intake" }).waitFor();
		await page.keyboard.press("Escape");
		const strip = page.locator(".gx-wb-tabs");
		expect(await strip.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(28, 33, 39)");
		const pane = await strip.boundingBox();
		const boxes = await page.locator(".gx-wb-tabs .bp6-tab, .gx-wb-tabs > .bp6-button").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
		if (!pane) throw new Error("Workbench tabs must be visible");
		expect(boxes).toHaveLength(5);
		for (const box of boxes) {
			expect(box.x).toBeGreaterThanOrEqual(pane.x);
			expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width);
		}
		expect(await page.locator(".gx-wb-tabs").evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(316);
		await page.getByRole("button", { name: "Show activity" }).click();
		expect(await page.getByRole("tab", { name: "Activity", exact: true }).getAttribute("aria-selected")).toBe("true");
		const destination = page.locator(".gx-wb-moveto");
		expect(await destination.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(await destination.evaluate((el) => el.clientWidth));
		expect(await destination.getByRole("button", { name: "Investigations collection In progress" }).count()).toBe(1);
		const caret = destination.locator("svg").last();
		expect(await caret.evaluate((el) => el.getBoundingClientRect().width)).toBe(16);
		expect(await caret.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(await destination.evaluate((el) => el.getBoundingClientRect().right));
		expect(await destination.locator(".gx-wb-moveto-board").evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
		await page.setViewportSize({ width: 1280, height: 720 });
		expect(await page.locator(".gx-wb-tabs").evaluate((element) => getComputedStyle(element).columnGap)).toBe("20px");
		expect(await page.locator(".bp6-tab-list").evaluate((element) => getComputedStyle(element).columnGap)).toBe("20px");
		} finally {
			await browser.close();
		}
	} finally {
		await server.stop(true);
	}
});
