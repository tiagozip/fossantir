import { afterAll, beforeAll, expect, test } from "bun:test";
import { login } from "./auth-server";

const origin = process.env.FOSSANTIR_DOSSIER_TEST_ORIGIN;
const browserTest = test.skipIf(!origin);
let browser: Awaited<ReturnType<typeof import("playwright").chromium.launch>>;
let page: import("playwright").Page;
let cookie = "";
let id = "";

beforeAll(async () => {
	if (!origin) return;
	const { chromium } = await import("playwright");
	cookie = (await login(origin, "admin", process.env.FOSSANTIR_ADMIN_PASSWORD ?? "dossier-frame-pass")).cookie;
	const response = await fetch(`${origin}/gotham/api/v1/dossiers`, {
		method: "POST",
		headers: { cookie, "content-type": "application/json" },
		body: JSON.stringify({ title: "Frame verification", objects: [], content: [{ type: "h2", spans: [{ text: "Summary" }] }, { type: "p", spans: [{ text: "A saved report used to verify the editor frame." }] }] }),
	});
	expect(response.ok).toBe(true);
	id = (await response.json()).id;
	browser = await chromium.launch({ headless: true });
	page = await browser.newPage({ viewport: { width: 1165, height: 701 }, deviceScaleFactor: 1 });
	await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice(cookie.indexOf("=") + 1), url: origin }]);
	await page.goto(`${origin}/workspace/dossier?dossier=${encodeURIComponent(id)}`);
	await page.locator(".gx-ds-doc").waitFor();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	if (origin && id) await fetch(`${origin}/gotham/api/v1/dossiers/${encodeURIComponent(id)}`, { method: "DELETE", headers: { cookie } });
});

browserTest("matches the reference frame at its native viewport", async () => {
	const geometry = await page.evaluate(() => {
		const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON();
		return {
			bar: rect(".gx-bar"),
			toolbar: rect(".gx-ds-toolbar"),
			outline: rect(".gx-ds-outline"),
			page: rect(".gx-ds-page"),
			background: getComputedStyle(document.querySelector(".gx-ds")!).backgroundColor,
			toolbarBackground: getComputedStyle(document.querySelector(".gx-ds-toolbar")!).backgroundColor,
			outlineDot: getComputedStyle(document.querySelector(".gx-ds")!).getPropertyValue("--gx-ds-outline-current-dot").trim(),
			textLeft: rect(".gx-ds-doc").x + Number.parseFloat(getComputedStyle(document.querySelector(".gx-ds-doc")!).paddingLeft),
		};
	});
	expect(geometry.bar.height).toBe(27);
	expect(geometry.toolbar.y).toBe(27);
	expect(geometry.toolbar.height).toBe(37);
	expect(geometry.outline.width).toBe(260);
	expect(geometry.page.y).toBe(64);
	expect(geometry.page.right).toBe(1165);
	expect(geometry.page.bottom).toBe(701);
	expect(geometry.textLeft).toBe(340);
	expect(geometry.background).toBe("rgb(255, 255, 255)");
	expect(geometry.toolbarBackground).toBe("rgb(246, 247, 249)");
	expect(geometry.outlineDot).toBe("#44637f");
});

browserTest("keeps the compact search at the end of the desktop editor bar", async () => {
	const search = page.locator(".gx-bar-search");
	const bounds = await search.boundingBox();
	expect(bounds?.x).toBe(1047);
	expect(bounds?.width).toBe(112);
	expect(bounds?.height).toBe(20);
	expect(await search.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgba(0, 0, 0, 0)");
	const account = await page.locator(".gx-bar-account").boundingBox();
	expect(account?.x).toBeLessThan(1047);
	expect(await search.locator(".bp6-input-group").evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("0px");
	const input = search.getByRole("textbox", { name: "Search" });
	await input.fill("report");
	expect(await input.inputValue()).toBe("report");
	expect(await search.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");
	await input.press("Escape");
	expect(await input.inputValue()).toBe("");
});

browserTest("keeps search and sharing visible beside long desktop titles", async () => {
	const title = "A long saved report title ".repeat(16);
	const response = await fetch(`${origin}/gotham/api/v1/dossiers/${encodeURIComponent(id)}`, {
		method: "PUT",
		headers: { cookie, "content-type": "application/json" },
		body: JSON.stringify({ title }),
	});
	expect(response.ok).toBe(true);
	await page.reload();
	await page.locator(".gx-ds-doc").waitFor();
	for (const width of [1165, 1000, 900, 801]) {
		await page.setViewportSize({ width, height: 701 });
		const bounds = await page.locator(".gx-bar").evaluate((el) => {
			const search = el.querySelector(".gx-bar-search")?.getBoundingClientRect();
			const share = el.querySelector(".gx-bar-share")?.getBoundingClientRect();
			if (!search || !share) throw new Error("Missing app bar controls");
			return { width: el.clientWidth, scrollWidth: el.scrollWidth, search: search.toJSON(), share: share.toJSON() };
		});
		expect(bounds.scrollWidth).toBe(bounds.width);
		expect(bounds.search.width).toBe(112);
		expect(bounds.search.right).toBeLessThanOrEqual(width);
		expect(bounds.share.x).toBeGreaterThanOrEqual(0);
		expect(bounds.share.right).toBeLessThanOrEqual(width);
		const input = page.locator(".gx-bar-search").getByRole("textbox", { name: "Search" });
		await input.click();
		expect(await input.evaluate((el) => el === document.activeElement)).toBe(true);
		await input.press("Escape");
	}
	await page.setViewportSize({ width: 1165, height: 701 });
	const restored = await fetch(`${origin}/gotham/api/v1/dossiers/${encodeURIComponent(id)}`, {
		method: "PUT",
		headers: { cookie, "content-type": "application/json" },
		body: JSON.stringify({ title: "Frame verification" }),
	});
	expect(restored.ok).toBe(true);
	await page.reload();
	await page.locator(".gx-ds-doc").waitFor();
});

browserTest("keeps reference menu order and functional navigation", async () => {
	const menu = page.getByRole("navigation", { name: "Menu" });
	expect(await menu.locator("button:not(.gx-bar-icon)").allTextContents()).toEqual(["File", "View", "Navigate", "Support"]);
	const positions = await page.evaluate(() => ({
		logo: document.querySelector(".gx-bar-logo")!.getBoundingClientRect().toJSON(),
		menus: document.querySelector(".gx-bar-menus")!.getBoundingClientRect().toJSON(),
		title: document.querySelector(".gx-bar-artifact")!.getBoundingClientRect().toJSON(),
		menuGap: getComputedStyle(document.querySelector(".gx-bar-menus")!).gap,
		menuPadding: getComputedStyle(document.querySelector(".gx-bar-menus .gx-bar-menu")!).paddingLeft,
		menuFontSize: getComputedStyle(document.querySelector(".gx-bar-menus .gx-bar-menu")!).fontSize,
	}));
	expect(positions.logo.width).toBe(34);
	expect(positions.menuGap).toBe("6px");
	expect(positions.menuPadding).toBe("6px");
	expect(positions.menuFontSize).toBe("12.5px");
	expect(positions.menus.x).toBeGreaterThanOrEqual(positions.logo.right);
	expect(positions.title.x).toBeGreaterThanOrEqual(positions.menus.right);
	await menu.getByRole("button", { name: "File", exact: true }).click();
	const save = page.getByRole("menuitem", { name: "Save", exact: true });
	await save.waitFor({ state: "visible" });
	expect(await save.isEnabled()).toBe(true);
	await page.keyboard.press("Escape");
	await menu.getByRole("button", { name: "Navigate", exact: true }).click();
	const gaia = page.getByRole("menuitem", { name: "Open Gaia", exact: true });
	await gaia.waitFor({ state: "visible" });
	expect(await gaia.isEnabled()).toBe(true);
	await page.keyboard.press("Escape");
});

browserTest("contains long outline labels while preserving vertical navigation", async () => {
	const response = await fetch(`${origin}/gotham/api/v1/dossiers/${encodeURIComponent(id)}`, {
		method: "PUT",
		headers: { cookie, "content-type": "application/json" },
		body: JSON.stringify({ title: "UnbrokenTitle".repeat(20), content: Array.from({ length: 80 }, (_, i) => ({ type: "h2", spans: [{ text: i === 0 ? "UnbrokenHeading".repeat(30) : `Section ${i}` }] })) }),
	});
	expect(response.ok).toBe(true);
	await page.reload();
	await page.locator(".gx-ds-outline-item").first().waitFor();
	const outline = await page.locator(".gx-ds-outline").evaluate((el) => {
		const title = el.querySelector(".gx-ds-outline-title")!;
		const heading = el.querySelector(".gx-ds-outline-item .bp6-button-text")!;
		return { width: el.clientWidth, scrollWidth: el.scrollWidth, height: el.clientHeight, scrollHeight: el.scrollHeight, title: { width: title.clientWidth, scrollWidth: title.scrollWidth }, heading: { width: heading.clientWidth, scrollWidth: heading.scrollWidth } };
	});
	expect(outline.scrollWidth).toBe(outline.width);
	expect(outline.title.scrollWidth).toBeGreaterThan(outline.title.width);
	expect(outline.heading.scrollWidth).toBeGreaterThan(outline.heading.width);
	expect(outline.scrollHeight).toBeGreaterThan(outline.height);
	await page.locator(".gx-ds-outline-item").last().click();
	expect(await page.locator(".gx-ds-outline").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	expect(await page.locator(".gx-ds-outline-item").last().textContent()).toBe("Section 79");
});

browserTest("opens the insert popover outside the scrolling toolbar", async () => {
	await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Insert", exact: true }).click();
	const search = page.getByPlaceholder("Search objects to mention");
	await search.waitFor();
	const insertInsets = await search.evaluate((el) => {
		const container = el.closest(".gx-ds-insert")!.getBoundingClientRect();
		const field = el.getBoundingClientRect();
		return { left: field.left - container.left, right: container.right - field.right };
	});
	expect(insertInsets).toEqual({ left: 8, right: 8 });
	const palette = await search.evaluate((el) => ({
		background: getComputedStyle(el.closest(".gx-ds-insert")!).backgroundColor,
		input: getComputedStyle(el).backgroundColor,
		text: getComputedStyle(el).color,
	}));
	expect(palette).toEqual({ background: "rgb(246, 247, 249)", input: "rgb(255, 255, 255)", text: "rgb(28, 33, 39)" });
	const bounds = await search.boundingBox();
	expect(bounds!.y).toBeGreaterThanOrEqual(64);
	expect(bounds!.x).toBeGreaterThanOrEqual(0);
	expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(1165);
	await search.click();
	await search.fill("No matching reference object");
	expect(await search.inputValue()).toBe("No matching reference object");
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await search.waitFor({ state: "hidden" });
});

browserTest("keeps the insert popover inside narrow viewports", async () => {
	try {
		for (const width of [320, 240]) {
			await page.setViewportSize({ width, height: 500 });
			const insert = page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Insert", exact: true });
			await insert.scrollIntoViewIfNeeded();
			await insert.click();
			const search = page.getByPlaceholder("Search objects to mention");
			await search.waitFor();
			const bounds = await search.boundingBox();
			if (!bounds) throw new Error("Missing Insert search");
			expect(bounds.x).toBe(8);
			expect(bounds.x + bounds.width).toBe(width - 8);
			await search.fill("Narrow report");
			expect(await search.inputValue()).toBe("Narrow report");
			await page.keyboard.press("Escape");
			await page.keyboard.press("Escape");
			await search.waitFor({ state: "hidden" });
		}
	} finally {
		await page.keyboard.press("Escape");
		await page.setViewportSize({ width: 1165, height: 701 });
		await page.locator(".gx-ds-toolbar").evaluate((el) => { el.scrollLeft = 0; });
	}
});

browserTest("keeps toolbar actions reachable with long edit metadata", async () => {
	await page.locator(".gx-ds-status").evaluate((el) => {
		el.textContent = `Edited just now by ${"An exceptionally long display name ".repeat(12)}`;
	});
	const geometry = await page.locator(".gx-ds-toolbar").evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
	expect(geometry.scroll).toBe(geometry.width);
	const link = await page.getByRole("button", { name: "Linked objects 0" }).boundingBox();
	expect(link!.x + link!.width).toBeLessThanOrEqual(1165);
	await page.getByRole("button", { name: "Linked objects 0" }).click();
	expect(await page.locator(".gx-ds-panel").isVisible()).toBe(true);
	await page.getByRole("button", { name: "Linked objects 0" }).click();
	await page.setViewportSize({ width: 600, height: 701 });
	await page.getByRole("button", { name: "Linked objects 0" }).click();
	expect(await page.locator(".gx-ds-panel").isVisible()).toBe(true);
	await page.getByRole("button", { name: "Linked objects 0" }).click();
	await page.setViewportSize({ width: 1165, height: 701 });
	await page.locator(".gx-ds-toolbar").evaluate((el) => { el.scrollLeft = 0; });
});

browserTest("keeps app bar menus and share reachable at narrow widths", async () => {
	await page.setViewportSize({ width: 320, height: 500 });
	const bar = page.locator(".gx-bar");
	const file = page.getByRole("navigation", { name: "Menu" }).getByRole("button", { name: "File", exact: true });
	await file.click();
	await page.getByRole("menuitem", { name: "Save", exact: true }).waitFor({ state: "visible" });
	await page.keyboard.press("Escape");
	const share = page.getByRole("button", { name: "Share", exact: true });
	await share.scrollIntoViewIfNeeded();
	expect(await bar.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
	await share.click();
	expect(await page.getByRole("button", { name: "Link copied", exact: true }).isVisible()).toBe(true);
	await bar.evaluate((el) => {
		(el as HTMLElement & { dossierIdentity?: string }).dossierIdentity = "editor";
	});
	await page.evaluate(() => {
		history.pushState(null, "", "/workspace/dossier");
		dispatchEvent(new PopStateEvent("popstate"));
	});
	await page.locator(".gx-dossier-home").waitFor();
	expect(await bar.evaluate((el) => el.scrollLeft)).toBe(0);
	expect(await bar.evaluate((el) => (el as HTMLElement & { dossierIdentity?: string }).dossierIdentity)).toBe("editor");
	await page.goBack();
	await page.locator(".gx-ds-doc").waitFor();
	expect(await bar.evaluate((el) => el.scrollLeft)).toBe(0);
	expect((await file.boundingBox())?.x).toBeGreaterThanOrEqual(0);
	await page.setViewportSize({ width: 1165, height: 701 });
	await bar.evaluate((el) => { el.scrollLeft = 0; });
});

browserTest("keeps all panes reachable on both sides of the responsive breakpoint", async () => {
	for (const width of [800, 801]) {
		await page.setViewportSize({ width, height: 300 });
		await page.getByRole("button", { name: "Linked objects 0" }).click();
		const bounds = await page.evaluate(() => {
			const body = document.querySelector(".gx-ds-body")!;
			const doc = document.querySelector(".gx-ds-page")!;
			const panel = document.querySelector(".gx-ds-panel")!;
			return { width: body.clientWidth, scrollWidth: body.scrollWidth, document: doc.getBoundingClientRect().toJSON(), panel: panel.getBoundingClientRect().toJSON() };
		});
		expect(bounds.scrollWidth).toBe(bounds.width);
		expect(bounds.document.width).toBeGreaterThanOrEqual(250);
		expect(bounds.document.height).toBeGreaterThanOrEqual(120);
		expect(bounds.panel.right).toBeLessThanOrEqual(width);
		const search = page.getByPlaceholder("Link an object");
		await search.scrollIntoViewIfNeeded();
		await search.click();
		expect(await search.evaluate((el) => document.activeElement === el)).toBe(true);
		await page.getByRole("button", { name: "Linked objects 0" }).click();
	}
	await page.setViewportSize({ width: 1165, height: 701 });
	await page.locator(".gx-ds-toolbar").evaluate((el) => { el.scrollLeft = 0; });
});

browserTest("scrolls the linked objects panel inside a short desktop frame", async () => {
	await page.setViewportSize({ width: 1165, height: 100 });
	await page.getByRole("button", { name: "Linked objects 0" }).click();
	try {
		const panel = page.locator(".gx-ds-panel");
		const search = page.getByPlaceholder("Link an object");
		await search.scrollIntoViewIfNeeded();
		expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		const bounds = await search.boundingBox();
		expect(bounds!.y).toBeGreaterThanOrEqual(64);
		expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(100);
		await search.click();
		expect(await search.evaluate((el) => document.activeElement === el)).toBe(true);
	} finally {
		await page.setViewportSize({ width: 1165, height: 701 });
		await page.getByRole("button", { name: "Linked objects 0" }).click();
	}
});

browserTest("keeps long linked object labels inside the narrow panel", async () => {
	const long = "An exceptionally long linked object title ".repeat(12);
	const response = await fetch(`${origin}/gotham/api/v1/dossiers/${encodeURIComponent(id)}`, {
		method: "PUT",
		headers: { cookie, "content-type": "application/json" },
		body: JSON.stringify({ objects: [`inv_people/${long}`] }),
	});
	expect(response.ok).toBe(true);
	await page.reload();
	await page.getByRole("button", { name: "Linked objects 1" }).waitFor();
	try {
		await page.setViewportSize({ width: 240, height: 500 });
		await page.getByRole("button", { name: "Linked objects 1" }).click();
		const panel = page.locator(".gx-ds-panel");
		const row = panel.locator(".gx-ds-obj");
		await row.waitFor();
		const sizes = await row.evaluate((el) => {
			const body = document.querySelector(".gx-ds-body");
			const label = el.querySelector(".gx-oe-ellipsis");
			const unlink = el.querySelector('[aria-label="Unlink object"]');
			if (!body || !label || !unlink) throw new Error("Missing panel controls");
			return { bodyWidth: body.clientWidth, bodyScroll: body.scrollWidth, panelWidth: el.closest(".gx-ds-panel")?.clientWidth, label: label.getBoundingClientRect().toJSON(), unlink: unlink.getBoundingClientRect().toJSON() };
		});
		expect(sizes.bodyScroll).toBe(sizes.bodyWidth);
		expect(sizes.panelWidth).toBe(240);
		expect(sizes.label.right).toBeLessThan(sizes.unlink.left);
		expect(sizes.unlink.right).toBeLessThanOrEqual(240);
		const search = page.getByPlaceholder("Link an object");
		await search.scrollIntoViewIfNeeded();
		await search.click();
		expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await page.setViewportSize({ width: 1165, height: 701 });
		if (await page.locator(".gx-ds-panel").count()) await page.getByRole("button", { name: "Linked objects 1" }).click();
		const restored = await fetch(`${origin}/gotham/api/v1/dossiers/${encodeURIComponent(id)}`, {
			method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ objects: [] }),
		});
		expect(restored.ok).toBe(true);
		await page.reload();
		await page.getByRole("button", { name: "Linked objects 0" }).waitFor();
	}
});

browserTest("keeps object profile header actions and cards usable at desktop and narrow viewports", async () => {
	const name = `UnbrokenPersonTitle${"X".repeat(260)}`;
	await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/P-LONG", (route) =>
		route.fulfill({ json: { __apiName: "inv_people", __primaryKey: "P-LONG", name, role: "Analyst" } }),
	);
	try {
		await page.goto(`${origin}/workspace/dossier?object=inv_people/P-LONG`);
		await page.getByRole("heading", { name: "Properties", exact: true }).waitFor();
		const desktop = await page.evaluate(() => {
			const head = document.querySelector(".gx-ov-head");
			const more = document.querySelector('[aria-label="More actions"]');
			const props = document.querySelector(".gx-ov-props");
			if (!head || !more || !props) throw new Error("Missing object profile controls");
			return { headWidth: head.clientWidth, headScroll: head.scrollWidth, more: more.getBoundingClientRect().toJSON(), props: props.getBoundingClientRect().toJSON() };
		});
		expect(desktop.headScroll).toBe(desktop.headWidth);
		expect(desktop.more.right).toBeLessThanOrEqual(1165);
		expect(desktop.props.width).toBeGreaterThanOrEqual(200);
		await page.setViewportSize({ width: 320, height: 500 });
		const narrow = await page.evaluate(() => {
			const ov = document.querySelector(".gx-ov");
			const head = document.querySelector(".gx-ov-head");
			const props = document.querySelector(".gx-ov-props");
			if (!ov || !head || !props) throw new Error("Missing object profile controls");
			return { width: ov.clientWidth, scrollWidth: ov.scrollWidth, headWidth: head.clientWidth, headScroll: head.scrollWidth, props: props.getBoundingClientRect().toJSON() };
		});
		expect(narrow.scrollWidth).toBe(320);
		expect(narrow.headScroll).toBe(narrow.headWidth);
		expect(narrow.props.width).toBeGreaterThanOrEqual(240);
		const create = page.locator(".gx-ov-head").getByRole("button", { name: "New dossier", exact: true });
		await create.scrollIntoViewIfNeeded();
		expect(await create.isVisible()).toBe(true);
	} finally {
		await page.unroute("**/api/v2/ontologies/fossantir/objects/inv_people/P-LONG");
		await page.setViewportSize({ width: 1165, height: 701 });
		await page.goto(`${origin}/workspace/dossier?dossier=${encodeURIComponent(id)}`);
		await page.locator(".gx-ds-doc").waitFor();
	}
});

browserTest("keeps the linked objects panel usable without changing frame height", async () => {
	await page.getByRole("button", { name: "Linked objects 0" }).click();
	const panel = await page.locator(".gx-ds-panel").boundingBox();
	expect(panel).toEqual({ x: 877, y: 64, width: 288, height: 637 });
	const panelStyle = await page.evaluate(() => ({
		background: getComputedStyle(document.querySelector(".gx-ds-panel")!).backgroundColor,
		borderLeft: getComputedStyle(document.querySelector(".gx-ds-panel")!).borderLeftColor,
		headColor: getComputedStyle(document.querySelector(".gx-ds-panel-head")!).color,
		inputBackground: getComputedStyle(document.querySelector(".gx-ds-panel .bp6-input")!).backgroundColor,
	}));
	expect(panelStyle).toEqual({
		background: "rgb(246, 247, 249)",
		borderLeft: "rgb(211, 216, 222)",
		headColor: "rgb(28, 33, 39)",
		inputBackground: "rgb(255, 255, 255)",
	});
	const searchGeometry = await page.locator(".gx-ds-panel-search").evaluate((el) => {
		const row = el.getBoundingClientRect();
		const field = el.querySelector("input")!.getBoundingClientRect();
		return { rowLeft: row.left, rowRight: row.right, fieldLeft: field.left, fieldRight: field.right };
	});
	expect(searchGeometry.fieldLeft - searchGeometry.rowLeft).toBe(12);
	expect(searchGeometry.rowRight - searchGeometry.fieldRight).toBe(12);
	await page.getByRole("button", { name: "Linked objects 0" }).click();
	expect(await page.locator(".gx-ds-panel").count()).toBe(0);
	await page.setViewportSize({ width: 320, height: 500 });
	await page.getByRole("button", { name: "Linked objects 0" }).click();
	const narrow = await page.evaluate(() => ({
		body: { width: document.querySelector(".gx-ds-body")!.clientWidth, scrollWidth: document.querySelector(".gx-ds-body")!.scrollWidth },
		outline: document.querySelector(".gx-ds-outline")!.getBoundingClientRect().toJSON(),
		doc: document.querySelector(".gx-ds-doc")!.getBoundingClientRect().toJSON(),
		panel: document.querySelector(".gx-ds-panel")!.getBoundingClientRect().toJSON(),
	}));
	expect(narrow.body.scrollWidth).toBe(320);
	expect(narrow.outline.width).toBe(320);
	expect(narrow.doc.width).toBeGreaterThanOrEqual(280);
	expect(narrow.panel.width).toBe(320);
	await page.getByPlaceholder("Link an object").scrollIntoViewIfNeeded();
	expect(await page.getByPlaceholder("Link an object").isVisible()).toBe(true);
	await page.getByRole("button", { name: "Linked objects 0" }).click();
	await page.setViewportSize({ width: 1165, height: 701 });
	await page.goto(`${origin}/workspace/dossier`);
	await page.locator(".gx-dossier-home").waitFor();
	expect((await page.locator(".gx-bar").boundingBox())?.height).toBe(32);
});
