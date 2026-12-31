import { expect, test } from "bun:test";
import { chromium, type Route } from "playwright";

const root = new URL("../../", import.meta.url);

const fixture = async () => {
	const bundle = await Bun.build({
		entrypoints: [new URL("web/gotham/main.tsx", root).pathname],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	if (!bundle.success) throw new Error("Graph bundle failed");
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Graph bundle was not emitted");
	const styles = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const pending = new Map<string, Route>();
		await page.route("http://localhost/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const link = path.match(/\/objectTypes\/(\w+)\/outgoingLinkTypes$/);
			if (link) {
				pending.set(link[1], route);
				return;
			}
			const object = path.match(/\/objects\/(sites|ports)\/1$/);
			if (object) return route.fulfill({ json: { __apiName: object[1], __primaryKey: "1", __title: object[1] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "sites", pk: "1" }, { type: "ports", pk: "1" }])));
		await page.addStyleTag({ content: styles.join("\n") });
		await page.addScriptTag({ content: js });
		await page.locator("[data-node]").nth(1).waitFor();
		const release = async (type: string) => {
			const route = pending.get(type);
			if (!route) throw new Error(`No pending link request for ${type}`);
			const response = page.waitForResponse((response) => response.url().endsWith(`/objectTypes/${type}/outgoingLinkTypes`));
			await route.fulfill({ json: { data: [{ apiName: `${type}Links`, displayName: `${type} links`, objectTypeApiName: type, cardinality: "MANY" }] } });
			await (await response).finished();
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		};
		return { browser, page, pending, release };
	} catch (error) {
		await browser.close();
		throw error;
	}
};

test("helper toggles expose their expanded state and controlled pane", async () => {
	const { browser, page } = await fixture();
	try {
		const rail = page.getByRole("navigation", { name: "Helpers" });
		const selection = rail.getByRole("button", { name: "Selection" });
		expect(await selection.getAttribute("aria-expanded")).toBe("false");
		await selection.click();
		expect(await selection.getAttribute("aria-expanded")).toBe("true");
		expect(await selection.getAttribute("aria-controls")).toBe("graph-helper-panel");
		await page.locator("#graph-helper-panel").waitFor();
		await selection.click();
		expect(await selection.getAttribute("aria-expanded")).toBe("false");
		expect(await page.locator("#graph-helper-panel").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("closing a helper from its keyboard control returns focus to its rail toggle", async () => {
	const { browser, page } = await fixture();
	try {
		const rail = page.getByRole("navigation", { name: "Helpers" });
		const selection = rail.getByRole("button", { name: "Selection" });
		await selection.click();
		await page.getByRole("button", { name: "Close helper", exact: true }).focus();
		await page.keyboard.press("Enter");
		expect(await page.locator("#graph-helper-panel").count()).toBe(0);
		expect(await selection.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await selection.getAttribute("aria-expanded")).toBe("false");
		await page.keyboard.press("Space");
		await page.getByRole("complementary", { name: "Selection", exact: true }).waitFor();
		expect(await selection.getAttribute("aria-expanded")).toBe("true");
		await selection.focus();
		const hint = page.locator(".gg-view-tooltip .bp6-popover-content").getByText("Selection", { exact: true });
		await hint.waitFor();
		expect(await hint.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
	} finally {
		await browser.close();
	}
}, 240_000);

test("drawer toggles expose their expanded state and Close returns focus to the active toggle", async () => {
	const { browser, page } = await fixture();
	try {
		const table = page.getByRole("button", { name: "Table", exact: true });
		const timeline = page.getByRole("button", { name: "Timeline", exact: true });
		expect(await table.getAttribute("aria-expanded")).toBe("false");
		await table.click();
		const id = await table.getAttribute("aria-controls");
		expect(id).toBe("graph-drawer");
		expect(await table.getAttribute("aria-expanded")).toBe("true");
		await table.focus();
		const hint = page.locator(".gg-view-tooltip .bp6-popover-content").getByText("Table", { exact: true });
		await hint.waitFor();
		expect(await hint.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
		const hintBox = await hint.boundingBox();
		const tableBox = await table.boundingBox();
		if (!hintBox || !tableBox) throw new Error("Table tooltip was not rendered");
		expect(hintBox.y + hintBox.height).toBeLessThanOrEqual(tableBox.y);
		await timeline.click();
		const pane = page.getByRole("region", { name: "Timeline", exact: true });
		expect(await pane.getAttribute("id")).toBe(id);
		expect(await table.getAttribute("aria-expanded")).toBe("false");
		expect(await timeline.getAttribute("aria-expanded")).toBe("true");
		await pane.getByRole("button", { name: "Close", exact: true }).focus();
		await page.keyboard.press("Enter");
		expect(await pane.count()).toBe(0);
		expect(await timeline.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await timeline.getAttribute("aria-expanded")).toBe("false");
	} finally {
		await browser.close();
	}
}, 240_000);

test("an empty visible graph explains active filters and can recover", async () => {
	const { browser, page } = await fixture();
	try {
		await page.locator('[data-node="sites:1"]').click({ button: "right" });
		await page.locator(".gg-context-menu .gg-menu").getByText("Add selection as filter", { exact: true }).click();
		await page.getByText("Object types", { exact: true }).waitFor();
		const siteSwitch = page.getByText("sites", { exact: true }).locator("xpath=ancestor::label[1]");
		await siteSwitch.click();
		expect(await page.locator("[data-node]").count()).toBe(0);
		await page.getByText("No objects are visible", { exact: true }).waitFor();
		const clear = page.getByRole("button", { name: "Clear filters", exact: true });
		await clear.focus();
		await page.keyboard.press("Enter");
		expect(await page.locator("[data-node]").count()).toBe(2);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Close helper");
		expect(await page.getByText("No objects are visible", { exact: true }).count()).toBe(0);
		await page.getByRole("button", { name: "Close helper" }).click();
		await page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Layers", exact: true }).click();
		await page.getByText("sites", { exact: true }).locator("xpath=ancestor::label[1]").click();
		await page.getByText("ports", { exact: true }).locator("xpath=ancestor::label[1]").click();
		await page.getByRole("button", { name: "Close helper" }).click();
		await page.getByRole("button", { name: "Clear filters", exact: true }).focus();
		await page.keyboard.press("Enter");
		expect(await page.locator("[data-node]").count()).toBe(2);
		expect(await page.evaluate(() => document.activeElement?.closest(".gg-find") !== null)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("a pending menu dismissal does not steal focus from filter recovery", async () => {
	const { browser, page } = await fixture();
	try {
		const node = page.locator('[data-node="sites:1"]');
		await node.focus();
		await page.keyboard.press("Shift+F10");
		await page.locator(".gg-context-menu .gg-menu").getByText("Add selection as filter", { exact: true }).click();
		const clear = page.getByRole("button", { name: "Clear selection filter", exact: true });
		await clear.focus();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await clear.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("Enter");
		expect(await page.locator("[data-node]").count()).toBe(2);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Close helper");
	} finally {
		await browser.close();
	}
}, 240_000);

test("opening Edit label keeps keyboard focus in its dialog", async () => {
	const { browser, page } = await fixture();
	try {
		await page.locator('[data-node="sites:1"]').click({ button: "right" });
		await page.locator(".gg-context-menu .gg-menu").getByText("Edit label…", { exact: true }).click();
		const editor = page.getByRole("textbox", { name: "Object label" });
		await editor.waitFor({ state: "visible" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Object label");
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type("Harbor observation");
		expect(await editor.inputValue()).toBe("Harbor observation");
		await page.getByRole("button", { name: "Cancel", exact: true }).focus();
		await page.keyboard.press("Enter");
		await page.getByRole("dialog", { name: "Edit label" }).waitFor({ state: "hidden" });
		expect(await page.locator('[data-node="sites:1"]').evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.locator('[data-node="sites:1"] .gg-label').textContent()).toBe("sites");
	} finally {
		await browser.close();
	}
}, 240_000);

test("label Save and Escape restore node focus without overwriting newer focus", async () => {
	const { browser, page } = await fixture();
	try {
		const node = page.locator('[data-node="sites:1"]');
		const openLabel = async () => {
			await node.click({ button: "right" });
			await page.locator(".gg-context-menu .gg-menu").getByText("Edit label…", { exact: true }).click();
			await page.getByRole("textbox", { name: "Object label" }).waitFor();
		};
		await openLabel();
		await page.keyboard.press("Escape");
		await page.getByRole("dialog", { name: "Edit label" }).waitFor({ state: "hidden" });
		expect(await node.evaluate((element) => element === document.activeElement)).toBe(true);
		await openLabel();
		await page.getByRole("textbox", { name: "Object label" }).fill("Harbor observation");
		await page.getByRole("button", { name: "Save", exact: true }).focus();
		await page.keyboard.press("Enter");
		await page.getByRole("dialog", { name: "Edit label" }).waitFor({ state: "hidden" });
		expect(await node.locator(".gg-label").textContent()).toBe("Harbor observation");
		expect(await node.evaluate((element) => element === document.activeElement)).toBe(true);
		await openLabel();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		const timeline = page.getByRole("button", { name: "Timeline", exact: true });
		await timeline.focus();
		await page.getByRole("dialog", { name: "Edit label" }).waitFor({ state: "hidden" });
		expect(await timeline.evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("selection filter hides other nodes without deleting them and can be cleared", async () => {
	const { browser, page } = await fixture();
	try {
		const selected = page.locator('[data-node="sites:1"]');
		await selected.focus();
		await page.keyboard.press("Shift+F10");
		await page.locator(".gg-context-menu .gg-menu").getByText("Add selection as filter", { exact: true }).click();
		expect(await page.locator("[data-node]").count()).toBe(1);
		expect(await selected.count()).toBe(1);
		const clear = page.getByRole("button", { name: "Clear selection filter", exact: true });
		await clear.focus();
		await page.keyboard.press("Enter");
		expect(await page.locator("[data-node]").count()).toBe(2);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Close helper");
	} finally {
		await browser.close();
	}
}, 240_000);

test("SVG nodes expose button semantics and pressed state to keyboard users", async () => {
	const { browser, page } = await fixture();
	try {
		const site = page.getByRole("button", { name: "sites", exact: true });
		expect(await site.getAttribute("aria-pressed")).toBe("false");
		await site.focus();
		await page.keyboard.press("Enter");
		expect(await site.getAttribute("aria-pressed")).toBe("true");
		await page.keyboard.press("Space");
		expect(await site.getAttribute("aria-pressed")).toBe("true");
		await page.keyboard.press("Control+Space");
		expect(await site.getAttribute("aria-pressed")).toBe("false");
	} finally {
		await browser.close();
	}
}, 240_000);

test("lost pointer capture cancels graph drags before later pointer motion", async () => {
	const { browser, page } = await fixture();
	try {
		const node = page.locator('[data-node="sites:1"]');
		const tile = await node.locator(".gg-tile").boundingBox();
		if (!tile) throw new Error("Node tile was not rendered");
		const before = await node.getAttribute("transform");
		const x = tile.x + tile.width / 2;
		const y = tile.y + tile.height / 2;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await node.evaluate((element) => element.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true, pointerId: 1 })));
		await page.mouse.move(x + 60, y + 40);
		await page.mouse.up();
		expect(await node.getAttribute("transform")).toBe(before);
	} finally {
		await browser.close();
	}
}, 240_000);

test("dragging a node while toggling it off does not move either node", async () => {
	const { browser, page } = await fixture();
	try {
		const a = page.locator('[data-node="sites:1"]');
		const b = page.locator('[data-node="ports:1"]');
		await a.click();
		await b.click({ modifiers: ["Shift"] });
		expect(await a.getAttribute("aria-pressed")).toBe("true");
		expect(await b.getAttribute("aria-pressed")).toBe("true");
		const point = await b.locator(".gg-tile").boundingBox();
		if (!point) throw new Error("Node tile was not rendered");
		const before = await Promise.all([a.getAttribute("transform"), b.getAttribute("transform")]);
		const x = point.x + point.width / 2;
		const y = point.y + point.height / 2;
		await page.mouse.move(x, y);
		await page.keyboard.down("Shift");
		await page.mouse.down();
		await page.mouse.move(x + 40, y + 30);
		await page.mouse.up();
		await page.keyboard.up("Shift");
		expect(await a.getAttribute("aria-pressed")).toBe("true");
		expect(await b.getAttribute("aria-pressed")).toBe("false");
		expect(await Promise.all([a.getAttribute("transform"), b.getAttribute("transform")])).toEqual(before);
	} finally {
		await browser.close();
	}
}, 240_000);

test("modifier deselect prevents a note from moving during the same gesture", async () => {
	const { browser, page } = await fixture();
	try {
		await page.getByRole("button", { name: "Add text", exact: true }).click();
		const note = page.locator("[data-note]");
		const before = await note.boundingBox();
		if (!before) throw new Error("Annotation was not rendered");
		await page.mouse.move(before.x + 2, before.y + 2);
		await page.keyboard.down("Shift");
		await page.mouse.down();
		await page.mouse.move(before.x + 42, before.y + 32);
		await page.mouse.up();
		await page.keyboard.up("Shift");
		expect(await note.getAttribute("class")).not.toContain("gg-selected");
		expect((await note.boundingBox())?.x).toBeCloseTo(before.x, 0);
		expect((await note.boundingBox())?.y).toBeCloseTo(before.y, 0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("annotations drag from their padding without intercepting text editing", async () => {
	const { browser, page } = await fixture();
	try {
		await page.getByRole("button", { name: "Add text", exact: true }).click();
		const note = page.locator("[data-note]");
		const before = await note.boundingBox();
		if (!before) throw new Error("Annotation was not rendered");
		await page.mouse.move(before.x + 2, before.y + 2);
		await page.mouse.down();
		await page.mouse.move(before.x + 42, before.y + 32);
		await page.mouse.up();
		const after = await note.boundingBox();
		if (!after) throw new Error("Annotation disappeared");
		expect(after.x).toBeCloseTo(before.x + 40, 0);
		expect(after.y).toBeCloseTo(before.y + 30, 0);
		expect(await note.getAttribute("class")).toContain("gg-selected");
		await note.locator(".bp6-editable-text").click();
		const editor = note.locator("textarea");
		await editor.fill("Coastal observation");
		expect(await editor.inputValue()).toBe("Coastal observation");
		const editing = await note.boundingBox();
		if (!editing) throw new Error("Annotation editor disappeared");
		await page.mouse.move(editing.x + 60, editing.y + 20);
		expect((await note.boundingBox())?.x).toBeCloseTo(editing.x, 0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("background context menu Escape returns focus to a reachable canvas control", async () => {
	const { browser, page } = await fixture();
	try {
		await page.getByRole("application", { name: "Graph canvas" }).click({ button: "right", position: { x: 20, y: 200 } });
		await page.locator(".gg-context-menu .gg-menu").waitFor();
		await page.keyboard.press("Escape");
		await page.locator(".gg-context-menu .gg-menu").waitFor({ state: "hidden" });
		await page.waitForFunction(() => !!document.activeElement?.closest(".gg-find"));
		expect(await page.locator("[data-node]").count()).toBe(2);
	} finally {
		await browser.close();
	}
}, 240_000);

test("closing a Graph context menu ignores its delayed link response", async () => {
	const { browser, page, pending, release } = await fixture();
	try {
		await page.locator('[data-node="sites:1"]').click({ button: "right" });
		await page.waitForFunction(() => !!document.querySelector(".gg-context-menu .gg-menu"));
		expect(pending.has("sites")).toBe(true);
		await page.keyboard.press("Escape");
		await page.locator(".gg-context-menu .gg-menu").waitFor({ state: "hidden" });
		await release("sites");
		expect(await page.locator(".gg-context-menu .gg-menu").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("Escape from an open menu preserves deliberately moved focus", async () => {
	const { browser, page } = await fixture();
	try {
		await page.locator('[data-node="sites:1"]').click({ button: "right" });
		await page.locator(".gg-context-menu .gg-menu").waitFor();
		const timeline = page.getByRole("button", { name: "Timeline", exact: true });
		await timeline.focus();
		await page.keyboard.press("Escape");
		await page.locator(".gg-context-menu .gg-menu").waitFor({ state: "hidden" });
		expect(await timeline.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("a delayed link response does not steal focus from another control", async () => {
	const { browser, page, release } = await fixture();
	try {
		await page.locator('[data-node="sites:1"]').click({ button: "right" });
		await page.locator(".gg-context-menu .gg-menu").waitFor();
		const timeline = page.getByRole("button", { name: "Timeline", exact: true });
		await timeline.focus();
		expect(await timeline.evaluate((element) => document.activeElement === element)).toBe(true);
		await release("sites");
		expect(await timeline.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("removing a focused node returns keyboard focus to the finder", async () => {
	const { browser, page } = await fixture();
	try {
		const node = page.locator('[data-node="sites:1"]');
		await node.focus();
		await page.keyboard.press("Shift+F10");
		await page.locator(".gg-context-menu .gg-menu").getByText("Remove", { exact: true }).click();
		await node.waitFor({ state: "detached" });
		await page.waitForFunction(() => !!document.activeElement?.closest(".gg-find"));
		expect(await page.locator('[data-node="ports:1"]').count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("a failed link lookup keeps the node menu usable without an unhandled rejection", async () => {
	const { browser, page, pending } = await fixture();
	try {
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.locator('[data-node="sites:1"]').click({ button: "right" });
		await page.locator(".gg-context-menu .gg-menu").waitFor();
		const route = pending.get("sites");
		if (!route) throw new Error("No pending sites lookup");
		await route.fulfill({ status: 503, json: { error: "Unavailable" } });
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(errors).toEqual([]);
		await page.locator(".gg-context-menu .gg-menu").getByText("Remove", { exact: true }).click();
		expect(await page.locator('[data-node="sites:1"]').count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("an older Graph context request cannot replace a newer node menu", async () => {
	const { browser, page, release } = await fixture();
	try {
		await page.locator('[data-node="sites:1"]').click({ button: "right" });
		await page.locator(".gg-context-menu .gg-menu").waitFor();
		await page.keyboard.press("Escape");
		await page.locator(".gg-context-menu .gg-menu").waitFor({ state: "hidden" });
		await page.locator('[data-node="ports:1"]').click({ button: "right" });
		await release("ports");
		const menu = page.locator(".gg-context-menu .gg-menu");
		const before = await menu.boundingBox();
		await release("sites");
		expect(await menu.boundingBox()).toEqual(before);
		const search = menu.getByText("Search around", { exact: true });
		await search.hover({ timeout: 5000 });
		const entities = search.locator("xpath=ancestor::li[1]").getByText("Entities", { exact: true });
		await entities.hover({ timeout: 5000 });
		const destinations = entities.locator("xpath=ancestor::li[1]").locator(".bp6-popover-content");
		await destinations.getByText("Show 1 relation with no linked object results", { exact: true }).hover({ timeout: 5000 });
		await destinations.getByText("ports", { exact: true }).waitFor({ timeout: 5000 });
		expect(await destinations.getByText("sites", { exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("Histogram bucket menu uses compact Graph styling and restores row focus", async () => {
	const { browser, page } = await fixture();
	try {
		const row = page.locator(".gg-row").first();
		await row.click({ button: "right" });
		const menu = page.locator(".gg-bucket-menu .gg-menu");
		await menu.waitFor();
		expect(await menu.evaluate((el) => getComputedStyle(el).minWidth)).toBe("120px");
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Drill down to current selection");
		await page.keyboard.press("ArrowDown");
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Remove other objects from graph");
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		await page.waitForFunction(() => !!document.activeElement?.closest(".gg-row"));
		expect(await row.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Shift+F10");
		await menu.waitFor();
		expect(await row.getAttribute("aria-pressed")).toBe("true");
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		await page.waitForFunction(() => !!document.activeElement?.closest(".gg-row"));
	} finally {
		await browser.close();
	}
}, 240_000);

test("context menu color swatches close the menu and color the node", async () => {
	const { browser, page } = await fixture();
	try {
		await page.locator('[data-node="sites:1"]').click({ button: "right" });
		const menu = page.locator(".gg-context-menu .gg-menu");
		await menu.waitFor();
		const style = menu.getByText("Style", { exact: true });
		await style.hover({ timeout: 5000 });
		const color = style.locator("xpath=ancestor::li[1]").getByText("Color", { exact: true });
		await color.hover({ timeout: 5000 });
		await page.getByRole("button", { name: "#CD4246" }).click();
		await menu.waitFor({ state: "hidden" });
		const icon = page.locator('[data-node="sites:1"] .gx-icon');
		expect(await icon.evaluate((element) => getComputedStyle(element).fill)).toBe("rgb(205, 66, 70)");
	} finally {
		await browser.close();
	}
}, 240_000);

test("an annotation-only graph hides the empty graph prompt behind the note", async () => {
	const { browser, page } = await fixture();
	try {
		await page.locator('[data-node="sites:1"]').click({ button: "right" });
		await page.locator(".gg-context-menu .gg-menu").getByText("Remove", { exact: true }).click();
		await page.locator('[data-node="ports:1"]').click({ button: "right" });
		await page.locator(".gg-context-menu .gg-menu").getByText("Remove", { exact: true }).click();
		await page.getByText("This graph is empty, add objects to get started.", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Add text", exact: true }).click();
		await page.locator("[data-note]").waitFor();
		expect(await page.getByText("This graph is empty, add objects to get started.", { exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);
