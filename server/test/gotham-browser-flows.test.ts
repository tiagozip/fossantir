import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
const origin = process.env.BROWSER_TEST_ORIGIN;
const browserTest = test.skipIf(!origin);
const root = join(import.meta.dir, "../..");
const file = {
	id: "review",
	title: "Supplier review",
	body: "North and South delivered on time.",
	annotations: [
		{ id: "a1", start: 0, end: 5, text: "North", links: [] },
		{ id: "a2", start: 10, end: 15, text: "South", links: [] },
	],
};
let browser: import("playwright").Browser;
let assets: Awaited<ReturnType<typeof Bun.build>>;

beforeAll(async () => {
	if (!origin) return;
	const { chromium } = await import("playwright");
	assets = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(assets.success).toBe(true);
	browser = await chromium.launch();
}, 240_000);

afterAll(() => browser?.close());

type ReaderDoc = Omit<typeof file, "annotations"> & { source?: string; annotations: { id: string; start: number; end: number; text: string; links: { type: string; pk: string; title: string }[] }[] };

const reader = async (documents: ReaderDoc[] = [file], url = `${origin}/workspace/browser`) => {
	const context = await browser.newContext();
	const page = await context.newPage();
	await context.route("**/*", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/browser") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><style>@font-face{font-family:source-sans-pro;src:url(/regular.woff2)}@font-face{font-family:source-sans-pro;font-weight:600;src:url(/semibold.woff2)}@font-face{font-family:source-sans-pro;font-weight:700;src:url(/bold.woff2)}</style><link rel="stylesheet" href="/core.css"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
		if (path === "/core.css") return route.fulfill({ path: join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		if (path === "/regular.woff2") return route.fulfill({ path: join(root, "bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2") });
		if (path === "/semibold.woff2") return route.fulfill({ path: join(root, "bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2") });
		if (path === "/bold.woff2") return route.fulfill({ path: join(root, "bundles/frontend/9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885.woff2") });
		const asset = assets.outputs.find((o) => o.path.endsWith(path.replace("app.", "main.")));
		if (asset) return route.fulfill({ contentType: asset.type, body: await asset.text() });
		if (path === "/gotham/api/v1/documents") return route.fulfill({ json: { data: documents } });
		if (path.endsWith("/review")) return route.fulfill({ json: { ...documents[0], ...route.request().postDataJSON() } });
		if (path === "/api/v2/ontologies/fossantir/objects/Supplier/north") return route.fulfill({ json: { __apiName: "Supplier", __primaryKey: "north", name: "North supplier", description: "Delivered early" } });
		if (path === "/api/v2/ontologies/fossantir/objects/Supplier/north%2Fsouth") return route.fulfill({ json: { __apiName: "Supplier", __primaryKey: "north/south", name: "North-South" } });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto(url);
	return page;
};

browserTest("tagging an unsaved generated object opens its new annotation picker", async () => {
	const page = await reader([], `${origin}/workspace/browser?object=Supplier%2Fnorth`);
	await page.route((url) => url.pathname === "/gotham/api/v1/documents" && page.url().includes("object="), async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		return route.fulfill({ json: { id: "saved-north", ...route.request().postDataJSON(), updatedAt: new Date().toISOString() } });
	});
	try {
		await page.locator(".gx-br-objtitle").filter({ hasText: "North supplier" }).waitFor();
		await page.getByRole("tab", { name: "Document" }).click();
		await page.locator(".gx-br-body > span").last().evaluate((span) => {
			const selection = getSelection();
			if (!span.firstChild || !selection) throw new Error("Missing passage");
			const range = document.createRange();
			range.setStart(span.firstChild, 1);
			range.setEnd(span.firstChild, 10);
			selection.removeAllRanges();
			selection.addRange(range);
			span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		await page.getByRole("button", { name: "Tag", exact: true }).click();
		await page.getByRole("combobox", { name: "Search objects to link" }).waitFor({ timeout: 3000 });
		expect(await page.getByRole("tab", { name: /^Tags/ }).getAttribute("aria-selected")).toBe("true");
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("North supplier");
	} finally {
		await page.context().close();
	}
});

for (const action of ["Tag", "Highlight selection"]) {
	browserTest(`drag across text then choose ${action}`, async () => {
		const page = await reader();
		try {
			const bounds = await page.locator(".gx-br-body > span").last().evaluate((span) => {
				const r = document.createRange();
				if (!span.firstChild) throw new Error("Missing passage");
				r.setStart(span.firstChild, 1);
				r.setEnd(span.firstChild, 10);
				const box = r.getBoundingClientRect();
				return { left: box.left, right: box.right, y: box.top + box.height / 2 };
			});
			await page.mouse.move(bounds.left, bounds.y);
			await page.mouse.down();
			await page.mouse.move(bounds.right, bounds.y, { steps: 4 });
			await page.mouse.up();
			if (action === "Highlight selection") await page.getByRole("button", { name: "Actions", exact: true }).last().click();
			const command = action === "Tag" ? page.getByRole("button", { name: "Tag", exact: true }) : page.getByRole("menuitem", { name: /Highlight selection/ });
			expect(await command.isEnabled()).toBe(true);
			await command.click();
			await page.getByRole("link", { name: "delivered", exact: true }).waitFor({ timeout: 3000 });
		} finally {
			await page.close();
		}
	});
}

browserTest("pressing T tags a selected passage and rejects an overlapping selection", async () => {
	const page = await reader();
	try {
		await page.locator(".gx-br-body > span").last().evaluate((span) => {
			const selection = getSelection();
			if (!span.firstChild || !selection) throw new Error("Missing passage or selection");
			const range = document.createRange();
			range.setStart(span.firstChild, 1);
			range.setEnd(span.firstChild, 10);
			selection.removeAllRanges();
			selection.addRange(range);
			span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		await page.getByRole("tab", { name: "Overview" }).focus();
		expect(await page.evaluate(() => {
			const key = new KeyboardEvent("keydown", { key: "t", bubbles: true, cancelable: true });
			return document.activeElement?.dispatchEvent(key);
		})).toBe(true);
		await page.locator(".gx-br-body").evaluate((body) => {
			if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		await page.keyboard.press("t");
		await page.getByRole("link", { name: "delivered", exact: true }).waitFor();
		await page.locator(".gx-br-body").evaluate((root) => {
			const selection = getSelection();
			if (!selection) throw new Error("Missing selection");
			const range = document.createRange();
			if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			range.selectNodeContents(root);
			selection.removeAllRanges();
			selection.addRange(range);
			root.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		await page.keyboard.press("t");
		await page.getByText("That text overlaps an existing tag", { exact: true }).waitFor();
		expect(await page.locator(".gx-br-mark").count()).toBe(3);
	} finally {
		await page.context().close();
	}
});

browserTest("a whitespace selection replaces a previous tag candidate", async () => {
	const page = await reader();
	try {
		const text = page.locator(".gx-br-body > span").last();
		const select = (start: number, end: number) => text.evaluate((span, [a, b]) => {
			const range = document.createRange();
			const selection = getSelection();
			if (!span.firstChild || !selection) throw new Error("Missing passage or selection");
			range.setStart(span.firstChild, a);
			range.setEnd(span.firstChild, b);
			selection.removeAllRanges();
			selection.addRange(range);
			span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		}, [start, end]);
		const tag = page.getByRole("button", { name: "Tag", exact: true });
		await select(1, 10);
		expect(await tag.isEnabled()).toBe(true);
		await select(0, 1);
		expect(await tag.isDisabled()).toBe(true);
	} finally {
		await page.close();
	}
});

browserTest("the tagging shortcut does not run from a focused result button", async () => {
	const page = await reader([file, { ...file, id: "other", title: "Other review" }]);
	try {
		await page.locator(".gx-br-body > span").last().evaluate((span) => {
			const selection = getSelection();
			if (!selection || !span.firstChild) throw new Error("Missing selection");
			const range = document.createRange();
			range.setStart(span.firstChild, 1);
			range.setEnd(span.firstChild, 10);
			selection.removeAllRanges();
			selection.addRange(range);
			span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		const other = page.getByRole("button", { name: /Other review Document/ });
		await other.focus();
		await other.press("t");
		expect(await page.locator(".gx-br-mark").count()).toBe(2);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Supplier review");
	} finally {
		await page.context().close();
	}
});

browserTest("the tagging shortcut ignores keyboard events from an open dialog", async () => {
	const page = await reader();
	try {
		await page.locator(".gx-br-body > span").last().evaluate((span) => {
			const selection = getSelection();
			if (!selection || !span.firstChild) throw new Error("Missing selection");
			const range = document.createRange();
			range.setStart(span.firstChild, 1);
			range.setEnd(span.firstChild, 10);
			selection.removeAllRanges();
			selection.addRange(range);
			span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		await page.getByRole("button", { name: "New document", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "New document" });
		await dialog.waitFor();
		expect(await dialog.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true, cancelable: true })))).toBe(true);
		expect(await page.locator(".gx-br-mark").count()).toBe(2);
	} finally {
		await page.context().close();
	}
});

browserTest("annotation object picker supports keyboard search and selection", async () => {
	const page = await reader();
	await page.route("**/api/v2/ontologies/fossantir/objectTypes**", (route) => route.fulfill({ json: { data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", properties: {} }] } }));
	const searches: unknown[] = [];
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/search", (route) => {
		searches.push(route.request().postDataJSON());
		return route.fulfill({ json: { data: [{ __apiName: "Supplier", __primaryKey: "north", name: "North supplier" }, { __apiName: "Supplier", __primaryKey: "south", name: "South supplier" }] } });
	});
	try {
		await page.reload();
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Tag object" }).first().click();
		const input = page.getByRole("combobox", { name: "Search objects to link" });
		await input.fill("supplier");
		await page.getByRole("option", { name: /North supplier/ }).waitFor();
		await input.press("End");
		const nextSearch = page.waitForResponse((response) => response.url().endsWith("/Supplier/search") && response.request().postDataJSON()?.where?.value === "supplier ");
		await input.press("Space");
		expect(await input.inputValue()).toBe("supplier ");
		expect(await input.getAttribute("aria-expanded")).toBe("true");
		await nextSearch;
		await page.getByRole("option", { name: /North supplier/ }).waitFor();
		await input.press("ArrowDown");
		const selected = page.getByRole("option", { name: /South supplier/ });
		expect(await selected.getAttribute("aria-selected")).toBe("true");
		expect(await selected.evaluate((el) => el.classList.contains("bp6-active"))).toBe(true);
		await input.evaluate((el) => {
			el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
		});
		expect(await page.getByRole("option", { name: /South supplier/ }).count()).toBe(1);
		await input.evaluate((el) => el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
		await input.press("Enter");
		await page.getByRole("button", { name: /South supplier Remove tag/ }).waitFor();
		await page.waitForSelector("#browser-tag-a1:focus");
		expect(searches[0]).toEqual({ pageSize: 12, where: { type: "containsAllTermsInOrder", field: "", value: "supplier" } });
	} finally {
		await page.context().close();
	}
});

browserTest("keyboard annotation suggestions stay inside the scrolling list", async () => {
	const page = await reader();
	await page.setViewportSize({ width: 1000, height: 600 });
	await page.route("**/api/v2/ontologies/fossantir/objectTypes**", (route) => route.fulfill({ json: { data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", properties: {} }] } }));
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/search", (route) => route.fulfill({ json: { data: Array.from({ length: 12 }, (_, i) => ({ __apiName: "Supplier", __primaryKey: String(i), name: `Supplier ${i}` })) } }));
	try {
		await page.reload();
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Tag object" }).first().click();
		const input = page.getByRole("combobox", { name: "Search objects to link" });
		await input.fill("supplier");
		await page.getByRole("option", { name: /Supplier 0/ }).waitFor();
		for (const _ of Array.from({ length: 11 })) await input.press("ArrowDown");
		const geometry = await page.locator(".gx-search-menu").evaluate((list) => {
			const selected = list.querySelector('[aria-selected="true"]');
			if (!selected) throw new Error("Missing keyboard selection");
			return { top: selected.getBoundingClientRect().top, bottom: selected.getBoundingClientRect().bottom, listTop: list.getBoundingClientRect().top, listBottom: list.getBoundingClientRect().bottom };
		});
		expect(geometry.top).toBeGreaterThanOrEqual(geometry.listTop);
		expect(geometry.bottom).toBeLessThanOrEqual(geometry.listBottom);
		expect(await input.evaluate((el) => document.activeElement === el)).toBe(true);
	} finally {
		await page.context().close();
	}
});

browserTest("annotation object search closes on Escape and can reopen", async () => {
	const page = await reader();
	await page.route("**/api/v2/ontologies/fossantir/objectTypes**", (route) => route.fulfill({ json: { data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", properties: {} }] } }));
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/search", (route) => route.fulfill({ json: { data: [{ __apiName: "Supplier", __primaryKey: "north", name: "North supplier" }] } }));
	try {
		await page.reload();
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Tag object" }).first().click();
		const input = page.getByRole("combobox", { name: "Search objects to link" });
		await input.fill("supplier");
		await page.getByRole("option", { name: /North supplier/ }).waitFor();
		await input.press("Escape");
		await page.getByRole("option", { name: /North supplier/ }).waitFor({ state: "hidden" });
		expect(await input.getAttribute("aria-expanded")).toBe("false");
		await input.press("Enter");
		expect(await input.getAttribute("aria-expanded")).toBe("false");
		await input.press("ArrowDown");
		await page.getByRole("option", { name: /North supplier/ }).waitFor();
		await input.press("Enter");
		await page.getByRole("button", { name: /North supplier Remove tag/ }).waitFor();
	} finally {
		await page.context().close();
	}
});

browserTest("an older annotation object query cannot replace newer results", async () => {
	const page = await reader();
	let resolveOld: (() => void) | undefined;
	let resolveStarted: (() => void) | undefined;
	const started = new Promise<void>((resolve) => { resolveStarted = resolve; });
	let calls = 0;
	await page.route("**/api/v2/ontologies/fossantir/objectTypes**", (route) => route.fulfill({ json: { data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", properties: {} }] } }));
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/search", async (route) => {
		calls++;
		if (calls === 1) {
			resolveStarted?.();
			await new Promise<void>((resolve) => { resolveOld = resolve; });
			return route.fulfill({ json: { data: [{ __apiName: "Supplier", __primaryKey: "north", name: "North supplier" }] } });
		}
		return route.fulfill({ json: { data: [{ __apiName: "Supplier", __primaryKey: "south", name: "South supplier" }] } });
	});
	try {
		await page.reload();
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Tag object" }).first().click();
		const input = page.getByRole("combobox", { name: "Search objects to link" });
		await input.fill("north");
		await started;
		await input.fill("south");
		await page.getByRole("option", { name: /South supplier/ }).waitFor();
		resolveOld?.();
		await page.waitForTimeout(100);
		expect(await page.locator(".gx-search-menu [role=option]").allTextContents()).toEqual(["South supplierSupplier"]);
	} finally {
		resolveOld?.();
		await page.context().close();
	}
});

browserTest("Escape before search completes does not reopen object suggestions", async () => {
	const page = await reader();
	let release: (() => void) | undefined;
	let resolveStarted: (() => void) | undefined;
	const started = new Promise<void>((resolve) => { resolveStarted = resolve; });
	await page.route("**/api/v2/ontologies/fossantir/objectTypes**", (route) => route.fulfill({ json: { data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", properties: {} }] } }));
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/search", async (route) => {
		resolveStarted?.();
		await new Promise<void>((resolve) => { release = resolve; });
		return route.fulfill({ json: { data: [{ __apiName: "Supplier", __primaryKey: "north", name: "North supplier" }] } });
	});
	try {
		await page.reload();
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Tag object" }).first().click();
		const input = page.getByRole("combobox", { name: "Search objects to link" });
		await input.fill("north");
		await started;
		await input.press("Escape");
		release?.();
		await page.waitForTimeout(300);
		expect(await input.getAttribute("aria-expanded")).toBe("false");
		await input.press("ArrowDown");
		await page.getByRole("option", { name: /North supplier/ }).waitFor();
	} finally {
		release?.();
		await page.context().close();
	}
});

browserTest("annotation object search distinguishes failure, retry and empty results", async () => {
	const page = await reader();
	let calls = 0;
	await page.route("**/api/v2/ontologies/fossantir/objectTypes**", (route) => route.fulfill({ json: { data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", properties: {} }] } }));
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/search", (route) => {
		calls++;
		return calls === 1 ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { data: [] } });
	});
	try {
		await page.reload();
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Tag object" }).first().click();
		const input = page.getByRole("combobox", { name: "Search objects to link" });
		await input.fill("north");
		await page.getByText("Could not search objects. Try again.").waitFor();
		await input.press("Enter");
		await page.getByText("No matching objects").waitFor();
		expect(calls).toBe(2);
	} finally {
		await page.context().close();
	}
});

browserTest("Enter does not retry an annotation search after Escape dismisses its error", async () => {
	const page = await reader();
	let calls = 0;
	await page.route("**/api/v2/ontologies/fossantir/objectTypes**", (route) => route.fulfill({ json: { data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", properties: {} }] } }));
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/search", (route) => {
		calls++;
		return route.fulfill({ status: 503, json: {} });
	});
	try {
		await page.reload();
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Tag object" }).first().click();
		const input = page.getByRole("combobox", { name: "Search objects to link" });
		await input.fill("north");
		await page.getByText("Could not search objects. Try again.").waitFor();
		await input.press("Escape");
		await page.getByText("Could not search objects. Try again.").waitFor({ state: "hidden" });
		await input.press("Enter");
		await page.waitForTimeout(350);
		expect(calls).toBe(1);
		expect(await input.getAttribute("aria-expanded")).toBe("false");
	} finally {
		await page.context().close();
	}
});

browserTest("annotation object search keeps usable results when another type fails", async () => {
	const page = await reader();
	await page.route("**/api/v2/ontologies/fossantir/objectTypes**", (route) => route.fulfill({ json: { data: ["Supplier", "Person"].map((apiName) => ({ apiName, displayName: apiName, primaryKey: "id", properties: {} })) } }));
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/search", (route) => route.fulfill({ json: { data: [{ __apiName: "Supplier", __primaryKey: "north", name: "North supplier" }] } }));
	await page.route("**/api/v2/ontologies/fossantir/objects/Person/search", (route) => route.fulfill({ status: 503, json: {} }));
	try {
		await page.reload();
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Tag object" }).first().click();
		await page.getByRole("combobox", { name: "Search objects to link" }).fill("north");
		await page.getByText("Some object types could not be searched").waitFor();
		await page.getByRole("option", { name: /North supplier/ }).click();
		await page.getByRole("button", { name: /North supplier Remove tag/ }).waitFor();
	} finally {
		await page.context().close();
	}
});

browserTest("removing an object tag stays in the document", async () => {
	const page = await reader([{ ...file, annotations: [{ ...file.annotations[0], links: [{ type: "Supplier", pk: "north", title: "North supplier" }] }] }]);
	try {
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Remove tag", exact: true }).click();
		await page.waitForFunction(() => !document.querySelector(".gx-br-tags .bp6-tag"));
		expect(new URL(page.url()).pathname).toBe("/workspace/browser");
	} finally {
		await page.close();
	}
});

browserTest("result actions target the right-clicked document", async () => {
	const page = await reader([file, { ...file, id: "other", title: "Other review", source: "Supplier/north" }]);
	try {
		await page.getByRole("button", { name: /Other review Object/ }).click({ button: "right" });
		const link = page.getByRole("menuitem", { name: "Open in new tab" });
		expect(await link.getAttribute("href")).toBe("/workspace/browser?document=other");
		expect(await link.getAttribute("target")).toBe("_blank");
		const menu = page.getByRole("menu").filter({ has: link });
		expect(await menu.evaluate((el) => [el.clientWidth, el.clientHeight, getComputedStyle(el).backgroundColor])).toEqual([159, 136, "rgb(56, 60, 71)"]);
		expect(await menu.getByRole("separator").count()).toBe(1);
		expect(await menu.evaluate((el) => {
			const labels = el.querySelectorAll(".gx-br-result-link .bp6-fill");
			return Array.from(labels, (label) => label.getBoundingClientRect().x - el.getBoundingClientRect().x);
		})).toEqual([24, 24]);
		if (process.env.BROWSER_MENU_SCREENSHOT) {
			expect(await page.evaluate(async () => {
				await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 12px source-sans-pro`)));
				return [400, 600, 700].every((weight) => document.fonts.check(`${weight} 12px source-sans-pro`));
			})).toBe(true);
			await menu.screenshot({ path: process.env.BROWSER_MENU_SCREENSHOT, animations: "disabled" });
		}

		expect(await menu.getByRole("menuitem").allTextContents()).toEqual(["Open in new tab", "Open in new window", "Search using title", "Add to dossier", "Add to graph", "Copy link"]);
		await page.getByRole("menuitem", { name: "Search using title" }).click();
		expect(await page.getByLabel("Keyword", { exact: true }).inputValue()).toBe("Other review");
		expect(await page.locator(".gx-br-result").count()).toBe(1);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Other review");
	} finally {
		await page.close();
	}
});

browserTest("a document without a source has only valid result commands", async () => {
	const page = await reader();
	try {
		await page.getByRole("button", { name: /Supplier review Document/ }).click({ button: "right" });
		const menu = page.getByRole("menu").filter({ has: page.getByRole("menuitem", { name: "Open in new tab" }) });
		await menu.waitFor();
		expect(await menu.getByRole("menuitem").allTextContents()).toEqual(["Open in new tab", "Open in new window", "Search using title", "Copy link"]);
		expect(await menu.evaluate((el) => [el.clientWidth, el.clientHeight])).toEqual([159, 86]);
	} finally {
		await page.close();
	}
});

browserTest("an unsaved object result opens in a new tab through an ontology permalink", async () => {
	const page = await reader([file], `${origin}/workspace/browser?object=Supplier%2Fnorth`);
	try {
		await page.getByText("North supplier", { exact: true }).first().waitFor();
		const row = page.getByRole("button", { name: /North supplier Object/ });
		await row.click({ button: "right" });
		const link = page.getByRole("menuitem", { name: "Open in new tab" });
		expect(await link.getAttribute("href")).toBe("/workspace/browser?object=Supplier%2Fnorth");
		const [tab] = await Promise.all([page.context().waitForEvent("page"), link.click()]);
		await tab.getByText("North supplier", { exact: true }).first().waitFor();
		await tab.close();
	} finally {
		await page.context().close();
	}
});

browserTest("bulk open uses the same Browser permalinks for saved and generated results", async () => {
	const pk = "north/south & east?#%";
	const source = `Supplier/${pk}`;
	const page = await reader([file], `${origin}/workspace/browser?object=${encodeURIComponent(source)}`);
	await page.route((url) => url.pathname === `/api/v2/ontologies/fossantir/objects/Supplier/${encodeURIComponent(pk)}`, (route) => route.fulfill({ json: { __apiName: "Supplier", __primaryKey: pk, name: "Reserved supplier" } }));
	try {
		await page.reload();
		await page.getByRole("button", { name: /Reserved supplier Object/ }).waitFor();
		await page.evaluate(() => {
			const opened: { url: string; target?: string; features?: string }[] = [];
			Object.assign(window, { opened });
			window.open = (url, target, features) => { opened.push({ url: String(url), target, features }); return null; };
		});
		await page.getByRole("button", { name: "Actions", exact: true }).first().click();
		await page.getByRole("menuitem", { name: "Open all objects in new tab" }).click();
		const opened = await page.evaluate(() => (window as unknown as { opened: { url: string; target: string; features: string }[] }).opened);
		expect(opened).toEqual([
			{ url: "/workspace/browser?document=review", target: "_blank", features: "noopener" },
			{ url: `/workspace/browser?object=${encodeURIComponent(source)}`, target: "_blank", features: "noopener" },
		]);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Reserved supplier");
		await page.goto(`${origin}${opened[0].url}`);
		await page.locator(".gx-br-objtitle").filter({ hasText: "Supplier review" }).waitFor();
		await page.goto(`${origin}${opened[1].url}`);
		await page.locator(".gx-br-objtitle").filter({ hasText: "Reserved supplier" }).waitFor();
	} finally {
		await page.context().close();
	}
});

browserTest("Open in new window opens the targeted document without replacing the reader", async () => {
	const page = await reader([file, { ...file, id: "other", title: "Other review" }]);
	try {
		await page.getByRole("button", { name: /Other review Document/ }).click({ button: "right" });
		const [popup] = await Promise.all([page.context().waitForEvent("page"), page.getByRole("menuitem", { name: "Open in new window" }).click()]);
		await popup.waitForURL("**/workspace/browser?document=other");
		expect(await popup.evaluate(() => window.opener === null)).toBe(true);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Supplier review");
	} finally {
		await page.context().close();
	}
});

browserTest("an ontology permalink survives document fallback while object fetch is pending", async () => {
	const page = await reader();
	let release: (() => void) | undefined;
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/north", async (route) => {
		await new Promise<void>((resolve) => { release = resolve; });
		return route.fulfill({ json: { __apiName: "Supplier", __primaryKey: "north", name: "North supplier" } });
	});
	try {
		await page.goto(`${origin}/workspace/browser?object=Supplier%2Fnorth`, { waitUntil: "domcontentloaded" });
		await page.getByRole("progressbar", { name: "Opening object" }).waitFor();
		expect(await page.locator(".gx-br-frame").count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("object")).toBe("Supplier/north");
		release?.();
		await page.getByText("North supplier", { exact: true }).first().waitFor();
		expect(new URL(page.url()).searchParams.get("object")).toBe("Supplier/north");
	} finally {
		release?.();
		await page.context().close();
	}
});

browserTest("a failed object permalink shows retry instead of another document", async () => {
	const page = await reader();
	let requests = 0;
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/north", async (route) => {
		requests++;
		if (requests === 1) return route.fulfill({ status: 503, json: {} });
		return route.fulfill({ json: { __apiName: "Supplier", __primaryKey: "north", name: "North supplier" } });
	});
	try {
		await page.goto(`${origin}/workspace/browser?object=Supplier%2Fnorth`);
		await page.getByText("Could not open the source object", { exact: true }).waitFor();
		expect(await page.locator(".gx-br-frame").count()).toBe(0);
		await page.getByRole("button", { name: "Retry" }).click();
		await page.getByText("North supplier", { exact: true }).first().waitFor();
		expect(requests).toBeGreaterThanOrEqual(2);
	} finally {
		await page.context().close();
	}
});

browserTest("selecting another document dismisses a failed object permalink", async () => {
	const page = await reader();
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/north", (route) => route.fulfill({ status: 503, json: {} }));
	try {
		await page.goto(`${origin}/workspace/browser?object=Supplier%2Fnorth`);
		await page.getByText("Could not open the source object", { exact: true }).waitFor();
		await page.getByRole("button", { name: /Supplier review Document/ }).click();
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Supplier review");
		expect(new URL(page.url()).searchParams.has("object")).toBe(false);
	} finally {
		await page.context().close();
	}
});

browserTest("selecting a document cancels a pending object response", async () => {
	const page = await reader();
	let release: (() => void) | undefined;
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/north", async (route) => {
		await new Promise<void>((resolve) => { release = resolve; });
		return route.fulfill({ json: { __apiName: "Supplier", __primaryKey: "north", name: "North supplier" } });
	});
	try {
		await page.goto(`${origin}/workspace/browser?object=Supplier%2Fnorth`, { waitUntil: "domcontentloaded" });
		await page.getByRole("progressbar", { name: "Opening object" }).waitFor();
		await page.getByRole("button", { name: /Supplier review Document/ }).click();
		await page.locator(".gx-br-frame").waitFor();
		release?.();
		await page.waitForTimeout(200);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Supplier review");
		expect(new URL(page.url()).searchParams.has("object")).toBe(false);
	} finally {
		release?.();
		await page.context().close();
	}
});

browserTest("malformed object permalinks do not hang the reader", async () => {
	const page = await reader([file], `${origin}/workspace/browser?object=Supplier`);
	try {
		await page.locator(".gx-br-frame").waitFor();
		expect(await page.getByRole("progressbar", { name: "Opening object" }).count()).toBe(0);
	} finally {
		await page.context().close();
	}
});

browserTest("same-app history navigation opens the requested source object", async () => {
	const page = await reader();
	try {
		await page.getByRole("button", { name: /Supplier review Document/ }).waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/browser?object=Supplier%2Fnorth");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("North supplier", { exact: true }).first().waitFor({ timeout: 3000 });
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("North supplier");
		await page.goBack();
		await page.waitForFunction(() => document.querySelector(".gx-br-objtitle")?.textContent === "Supplier review", null, { timeout: 3000 });
		await page.goForward();
		await page.waitForFunction(() => document.querySelector(".gx-br-objtitle")?.textContent === "North supplier", null, { timeout: 3000 });
	} finally {
		await page.context().close();
	}
});

browserTest("an object permalink clears filters that hide the requested reader", async () => {
	const page = await reader();
	try {
		await page.getByLabel("Keyword", { exact: true }).fill("Supplier review");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/browser?object=Supplier%2Fnorth");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator(".gx-br-objtitle").filter({ hasText: "North supplier" }).waitFor({ timeout: 3000 });
		expect(await page.getByLabel("Keyword", { exact: true }).inputValue()).toBe("");
		expect(new URL(page.url()).searchParams.get("object")).toBe("Supplier/north");
	} finally {
		await page.context().close();
	}
});

browserTest("a saved annotation source opens behind filters that hide its generated object", async () => {
	const annotated = { ...file, source: "Supplier/north", title: "Saved North review" };
	const page = await reader([annotated]);
	try {
		await page.getByLabel("Keyword", { exact: true }).fill("North supplier");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/browser?object=Supplier%2Fnorth");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator(".gx-br-objtitle").filter({ hasText: "Saved North review" }).waitFor({ timeout: 3000 });
		expect(await page.getByLabel("Keyword", { exact: true }).inputValue()).toBe("");
		await page.getByRole("tab", { name: "Document" }).click();
		expect(await page.getByRole("link", { name: "North", exact: true }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
});

browserTest("an object permalink decodes a reserved-character primary key exactly once", async () => {
	const page = await reader();
	const key = "north/a&b#c%2F?d";
	let path = "";
	await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/**", (route) => {
		path = new URL(route.request().url()).pathname;
		return route.fulfill({ json: { __apiName: "Supplier", __primaryKey: key, name: "Reserved key supplier" } });
	});
	try {
		await page.goto(`${origin}/workspace/browser?${new URLSearchParams({ object: `Supplier/${key}` })}`);
		await page.getByText("Reserved key supplier", { exact: true }).first().waitFor();
		expect(path).toBe(`/api/v2/ontologies/fossantir/objects/Supplier/${encodeURIComponent(key)}`);
	} finally {
		await page.context().close();
	}
});

browserTest("an object permalink prefers the saved annotation document for that source", async () => {
	const page = await reader([{ ...file, source: "Supplier/north", title: "Saved North review" }], `${origin}/workspace/browser?object=Supplier%2Fnorth`);
	try {
		await page.getByText("Saved North review", { exact: true }).first().waitFor();
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Saved North review");
		await page.getByRole("tab", { name: "Document" }).click();
		await page.getByRole("link", { name: "North", exact: true }).waitFor();
	} finally {
		await page.context().close();
	}
});

browserTest("keyboard result menu opens next to the focused result and Escape closes it", async () => {
	const page = await reader();
	try {
		const result = page.getByRole("button", { name: /Supplier review Document/ });
		await result.focus();
		await page.keyboard.press("Shift+F10");
		const menu = page.getByRole("menu").filter({ has: page.getByRole("menuitem", { name: "Open in new tab" }) });
		await menu.waitFor();
		const menuBounds = await menu.boundingBox();
		const resultBounds = await result.boundingBox();
		if (!menuBounds || !resultBounds) throw new Error("Missing menu or result bounds");
		expect(menuBounds.x).toBeGreaterThan(resultBounds.x - 5);
		expect(menuBounds.y).toBeGreaterThan(resultBounds.y - 5);
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		await page.keyboard.press("End");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toContain("Copy link");
		await page.keyboard.press("Home");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toContain("Open in new tab");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		expect(await page.getByLabel("Keyword", { exact: true }).inputValue()).toBe("Supplier review");
		await result.focus();
		await page.keyboard.press("Shift+F10");
		await menu.waitFor();
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		expect(await result.evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await page.close();
	}
});

browserTest("Open source object preserves reserved characters in its destination", async () => {
	const key = "north/south & east?#west";
	const page = await reader([{ ...file, source: `Supplier/${key}` }]);
	try {
		await page.getByRole("button", { name: "Actions", exact: true }).last().click();
		await page.getByRole("menuitem", { name: "Open source object", exact: true }).click();
		await page.waitForURL("**/workspace/dossier?**");
		const destination = new URL(page.url());
		expect(destination.searchParams.get("object")).toBe(`Supplier/${key}`);
		expect([...destination.searchParams.keys()]).toEqual(["object"]);
		expect(destination.hash).toBe("");
	} finally {
		await page.context().close();
	}
});

browserTest("a linked object can be sent to Graph from its result menu", async () => {
	const page = await reader([{ ...file, source: "Supplier/north/south" }]);
	try {
		await page.getByRole("button", { name: /Supplier review Object/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to graph" }).click();
		await page.waitForURL("**/workspace/graph");
		await page.getByText("North-South", { exact: true }).first().waitFor();
	} finally {
		await page.close();
	}
});

browserTest("Add to dossier links the source object once and handles retry", async () => {
	const page = await reader([{ ...file, source: "Supplier/north/south" }]);
	const writes: unknown[] = [];
	let failed = false;
	await page.route((url) => url.pathname.startsWith("/gotham/api/v1/dossiers"), async (route) => {
		const request = route.request();
		if (request.method() === "GET" && new URL(request.url()).pathname.endsWith("/dossiers")) return route.fulfill({ json: { data: [{ id: "d1", title: "Case file", objects: ["Person/a"] }] } });
		if (request.method() === "GET") return route.fulfill({ json: { id: "d1", title: "Case file", objects: ["Person/a"] } });
		if (!failed) {
			failed = true;
			return route.fulfill({ status: 503, json: {} });
		}
		writes.push(request.postDataJSON());
		return route.fulfill({ json: { id: "d1", title: "Case file", ...request.postDataJSON() } });
	});
	try {
		await page.getByRole("button", { name: /Supplier review Object/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		await page.getByLabel("Dossier", { exact: true }).selectOption("d1");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await page.getByRole("alert").getByText("Could not add the object. Try again.").waitFor();
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await page.getByRole("dialog", { name: "Add to dossier" }).waitFor({ state: "detached" });
		expect(writes).toEqual([{ objects: ["Person/a", "Supplier/north/south"] }]);
	} finally {
		await page.close();
	}
});

browserTest("Add to dossier prevents duplicate writes while save is pending", async () => {
	const page = await reader([{ ...file, source: "Supplier/north" }]);
	let writes = 0;
	let release: (() => void) | undefined;
	let started: (() => void) | undefined;
	const saving = new Promise<void>((resolve) => { started = resolve; });
	await page.route((url) => url.pathname.startsWith("/gotham/api/v1/dossiers"), async (route) => {
		const request = route.request();
		if (request.method() === "GET" && new URL(request.url()).pathname.endsWith("/dossiers")) return route.fulfill({ json: { data: [{ id: "d1", title: "Case file" }] } });
		if (request.method() === "GET") return route.fulfill({ json: { id: "d1", title: "Case file", objects: [] } });
		writes++;
		started?.();
		await new Promise<void>((resolve) => { release = resolve; });
		return route.fulfill({ json: { id: "d1", title: "Case file", ...request.postDataJSON() } });
	});
	try {
		await page.getByRole("button", { name: /Supplier review Object/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		await page.getByLabel("Dossier", { exact: true }).selectOption("d1");
		const add = page.getByRole("dialog", { name: "Add to dossier" }).getByRole("button", { name: /Add|Loading/ });
		await add.click();
		await saving;
		expect(await add.isDisabled()).toBe(true);
		expect(await page.getByRole("dialog", { name: "Add to dossier" }).getByRole("button", { name: "Close", exact: true }).count()).toBe(0);
		await page.keyboard.press("Escape");
		expect(await page.getByRole("dialog", { name: "Add to dossier" }).isVisible()).toBe(true);
		release?.();
		await page.getByRole("dialog", { name: "Add to dossier" }).waitFor({ state: "detached" });
		expect(writes).toBe(1);
	} finally {
		release?.();
		await page.context().close();
	}
});

browserTest("Escape cancels Add to dossier without writing", async () => {
	const page = await reader([{ ...file, source: "Supplier/north" }]);
	let writes = 0;
	await page.route((url) => url.pathname.startsWith("/gotham/api/v1/dossiers"), (route) => {
		if (route.request().method() !== "GET") writes++;
		return route.fulfill({ json: { data: [{ id: "d1", title: "Case file" }] } });
	});
	try {
		await page.getByRole("button", { name: /Supplier review Object/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		await page.getByRole("dialog", { name: "Add to dossier" }).waitFor();
		await page.getByLabel("Dossier", { exact: true }).focus();
		await page.keyboard.press("Escape");
		await page.getByRole("dialog", { name: "Add to dossier" }).waitFor({ state: "detached" });
		expect(writes).toBe(0);
	} finally {
		await page.context().close();
	}
});

browserTest("dossier picker distinguishes loading from failure and retries the list", async () => {
	const page = await reader([{ ...file, source: "Supplier/north" }]);
	let release: (() => void) | undefined;
	const held = new Promise<void>((resolve) => { release = resolve; });
	let reads = 0;
	const methods: string[] = [];
	await page.route((url) => url.pathname === "/gotham/api/v1/dossiers", async (route) => {
		methods.push(route.request().method());
		if (++reads === 1) {
			await held;
			return route.fulfill({ status: 503, json: {} });
		}
		return route.fulfill({ json: { data: [{ id: "d1", title: "Case file" }] } });
	});
	try {
		await page.getByRole("button", { name: /Supplier review Object/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to dossier" });
		const add = dialog.getByRole("button", { name: "Add", exact: true });
		await dialog.getByRole("progressbar", { name: "Loading dossiers" }).waitFor();
		expect(await add.isDisabled()).toBe(true);
		release?.();
		await dialog.getByRole("alert").getByText("Could not load dossiers. Try again.").waitFor();
		expect(await add.isDisabled()).toBe(true);
		await dialog.getByRole("button", { name: "Retry" }).focus();
		await page.keyboard.press("Enter");
		const destination = dialog.getByLabel("Dossier", { exact: true });
		await destination.waitFor();
		expect(await destination.inputValue()).toBe("d1");
		expect(await destination.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await add.isEnabled()).toBe(true);
		expect(methods).toEqual(["GET", "GET"]);
	} finally {
		release?.();
		await page.context().close();
	}
});

browserTest("dossier list retry does not take focus back from Cancel", async () => {
	const page = await reader([{ ...file, source: "Supplier/north" }]);
	let release: (() => void) | undefined;
	const second = new Promise<void>((resolve) => { release = resolve; });
	let reads = 0;
	await page.route((url) => url.pathname === "/gotham/api/v1/dossiers", async (route) => {
		if (++reads === 1) return route.fulfill({ status: 503, json: {} });
		await second;
		return route.fulfill({ json: { data: [{ id: "d1", title: "Case file" }] } });
	});
	try {
		await page.getByRole("button", { name: /Supplier review Object/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to dossier" });
		const retry = dialog.getByRole("button", { name: "Retry" });
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		const cancel = dialog.getByRole("button", { name: "Cancel" });
		await cancel.focus();
		release?.();
		await dialog.getByLabel("Dossier", { exact: true }).waitFor();
		expect(await cancel.evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		release?.();
		await page.context().close();
	}
});

browserTest("empty dossier picker explains how to create a destination", async () => {
	const page = await reader([{ ...file, source: "Supplier/north" }]);
	await page.route((url) => url.pathname === "/gotham/api/v1/dossiers", (route) => route.fulfill({ json: { data: [] } }));
	try {
		await page.getByRole("button", { name: /Supplier review Object/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		await page.getByText("No dossiers available. Create one in Dossier first.").waitFor();
		expect(await page.getByRole("button", { name: "Add", exact: true }).isDisabled()).toBe(true);
	} finally {
		await page.context().close();
	}
});

browserTest("adding an already linked object does not rewrite the dossier", async () => {
	const page = await reader([{ ...file, source: "Supplier/north" }]);
	let writes = 0;
	await page.route((url) => url.pathname.startsWith("/gotham/api/v1/dossiers"), async (route) => {
		if (route.request().method() !== "GET") writes++;
		const dossier = { id: "d1", title: "Case file", objects: ["Supplier/north"] };
		return route.fulfill({ json: new URL(route.request().url()).pathname.endsWith("/dossiers") ? { data: [dossier] } : dossier });
	});
	try {
		await page.getByRole("button", { name: /Supplier review Object/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		await page.getByLabel("Dossier", { exact: true }).selectOption("d1");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await page.getByRole("dialog", { name: "Add to dossier" }).waitFor({ state: "detached" });
		expect(writes).toBe(0);
	} finally {
		await page.close();
	}
});

browserTest("switching documents clears the previous text selection", async () => {
	const page = await reader([file, { ...file, id: "other", title: "Other review", body: "A completely different passage.", annotations: [] }]);
	try {
		await page.locator(".gx-br-body > span").last().evaluate((span) => {
			const selection = getSelection();
			if (!span.firstChild || !selection) throw new Error("Missing passage or selection");
			const range = document.createRange();
			range.setStart(span.firstChild, 1);
			range.setEnd(span.firstChild, 10);
			selection.removeAllRanges();
			selection.addRange(range);
			span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		expect(await page.getByRole("button", { name: "Tag", exact: true }).isEnabled()).toBe(true);
		await page.getByRole("button", { name: /Other review Document/ }).evaluate((button) => (button as HTMLElement).click());
		await page.locator(".gx-br-body", { hasText: "A completely different passage." }).waitFor();
		expect(await page.getByRole("button", { name: "Tag", exact: true }).isDisabled()).toBe(true);
	} finally {
		await page.close();
	}
});

browserTest("a delayed annotation save does not replace a newer document selection", async () => {
	const page = await reader([file, { ...file, id: "other", title: "Other review" }]);
	let release: (() => void) | undefined;
	const saving = new Promise<void>((resolve) => { release = resolve; });
	await page.route("**/gotham/api/v1/documents/review", async (route) => {
		await saving;
		return route.fulfill({ json: { ...file, ...route.request().postDataJSON() } });
	});
	try {
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByRole("button", { name: "Delete annotation" }).first().click();
		await page.getByRole("button", { name: /Other review Document/ }).click();
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Other review");
		const response = page.waitForResponse((response) => response.url().endsWith("/documents/review") && response.request().method() === "PUT");
		release?.();
		await response;
		const tagObject = page.getByRole("button", { name: "Tag object" }).first();
		await tagObject.locator(":scope:enabled").waitFor();
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Other review");
	} finally {
		release?.();
		await page.context().close();
	}
});

browserTest("inspect the selected passage from overview and the document tab", async () => {
	const page = await reader();
	try {
		await page.getByRole("link", { name: "South", exact: true }).click();
		await page.waitForSelector("#browser-tag-a2:focus");
		expect(await page.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
		await page.getByRole("tab", { name: "Document", exact: true }).click();
		await page.getByRole("link", { name: "North", exact: true }).press("Enter");
		await page.waitForSelector("#browser-tag-a1:focus");
		expect(await page.getByRole("tab", { name: /^Tags/ }).getAttribute("aria-selected")).toBe("true");
		if (process.env.BROWSER_TEST_SCREENSHOT) await page.screenshot({ path: process.env.BROWSER_TEST_SCREENSHOT });
	} finally {
		await page.close();
	}
});

browserTest("arrow keys move focus through search results without changing the reader", async () => {
	const other = { id: "other", title: "Other review", body: "East shipped late.", annotations: [] };
	const third = { id: "third", title: "Third review", body: "West shipped early.", annotations: [] };
	const page = await reader([file, other, third]);
	try {
		const results = page.locator(".gx-br-result");
		await results.nth(2).waitFor();
		const titles = await results.locator(".gx-br-result-title").allTextContents();
		await results.first().focus();
		const focused = () => page.evaluate(() => document.activeElement?.querySelector(".gx-br-result-title")?.textContent);
		await page.keyboard.press("ArrowDown");
		expect(await focused()).toBe(titles[1]);
		await page.keyboard.press("End");
		expect(await focused()).toBe(titles[2]);
		await page.keyboard.press("ArrowDown");
		expect(await focused()).toBe(titles[2]);
		await page.keyboard.press("Home");
		expect(await focused()).toBe(titles[0]);
		await page.keyboard.press("ArrowUp");
		expect(await focused()).toBe(titles[0]);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe(titles[0]);
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await page.waitForFunction((title) => document.querySelector(".gx-br-objtitle")?.textContent === title, titles[1]);
	} finally {
		await page.context().close();
	}
});

browserTest("escape cancels a selected passage before tagging", async () => {
	const page = await reader();
	try {
		await page.locator(".gx-br-body > span").last().evaluate((span) => {
			const selection = getSelection();
			if (!span.firstChild || !selection) throw new Error("Missing passage or selection");
			const range = document.createRange();
			range.setStart(span.firstChild, 1);
			range.setEnd(span.firstChild, 10);
			selection.removeAllRanges();
			selection.addRange(range);
			span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		const tag = page.getByRole("button", { name: "Tag", exact: true });
		expect(await tag.isEnabled()).toBe(true);
		await page.keyboard.press("Escape");
		expect(await tag.isDisabled()).toBe(true);
		expect(await page.evaluate(() => getSelection()?.isCollapsed ?? true)).toBe(true);
		await page.keyboard.press("t");
		expect(await page.locator(".gx-br-mark").count()).toBe(2);
	} finally {
		await page.context().close();
	}
});

browserTest("tagging a passage opens the object picker on the new tag", async () => {
	const page = await reader();
	try {
		await page.getByRole("tab", { name: "Document", exact: true }).click();
		await page.locator(".gx-br-body > span").last().evaluate((span) => {
			const selection = getSelection();
			if (!span.firstChild || !selection) throw new Error("Missing passage or selection");
			const range = document.createRange();
			range.setStart(span.firstChild, 1);
			range.setEnd(span.firstChild, 10);
			selection.removeAllRanges();
			selection.addRange(range);
			span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		await page.getByRole("button", { name: "Tag", exact: true }).click();
		const picker = page.getByRole("combobox", { name: "Search objects to link" });
		await picker.waitFor();
		expect(await page.getByRole("tab", { name: /^Tags/ }).getAttribute("aria-selected")).toBe("true");
		expect(await picker.evaluate((input) => input === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-br-note", { has: picker }).locator(".gx-br-quote").textContent()).toBe("delivered");
		await page.getByRole("button", { name: "Cancel tagging" }).click();
		expect(await picker.count()).toBe(0);
		expect(await page.getByRole("button", { name: "Tag object" }).count()).toBe(3);
	} finally {
		await page.context().close();
	}
});

browserTest("escape closes the suggestions and then cancels the object picker", async () => {
	const page = await reader();
	try {
		await page.getByRole("button", { name: "Tag object" }).first().click();
		const picker = page.getByRole("combobox", { name: "Search objects to link" });
		await picker.waitFor();
		await picker.fill("no");
		await page.getByRole("listbox").waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("listbox").waitFor({ state: "hidden" });
		expect(await picker.count()).toBe(1);
		await page.keyboard.press("Escape");
		await picker.waitFor({ state: "detached" });
		expect(await page.evaluate(() => document.activeElement?.id)).toBe("browser-tag-a1");
	} finally {
		await page.context().close();
	}
});

browserTest("link groups collapse and expand from the keyboard", async () => {
	const linked = { ...file, annotations: [{ ...file.annotations[0], links: [{ type: "Supplier", pk: "north", title: "North supplier" }] }, file.annotations[1]] };
	const page = await reader([linked]);
	try {
		await page.getByRole("tab", { name: /^Links/ }).click();
		const head = page.locator(".gx-br-group-head").first();
		const link = page.getByRole("button", { name: "North supplier" });
		await link.waitFor();
		await head.focus();
		await page.keyboard.press("Enter");
		await link.waitFor({ state: "hidden" });
		expect(await head.getAttribute("aria-expanded")).toBe("false");
		await page.keyboard.press("Space");
		await link.waitFor();
		expect(await head.getAttribute("aria-expanded")).toBe("true");
	} finally {
		await page.context().close();
	}
});

browserTest("dragging a result carries its object link for dossier and chat drops", async () => {
	const generated = { id: "supplier-north", title: "North supplier", body: "Delivered early", source: "Supplier/north&1", annotations: [] };
	const page = await reader([file, generated]);
	try {
		const drag = (name: RegExp) => page.getByRole("button", { name }).evaluate((button) => {
			const transfer = new DataTransfer();
			const event = new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer });
			button.dispatchEvent(event);
			return { draggable: (button as HTMLElement).draggable, uri: transfer.getData("text/uri-list"), text: transfer.getData("text/plain") };
		});
		const object = await drag(/North supplier/);
		expect(object.draggable).toBe(true);
		const url = new URL(object.uri);
		expect(url.pathname).toBe("/workspace/dossier");
		expect(url.searchParams.get("object")).toBe("Supplier/north&1");
		expect(object.text).toBe("North supplier");
		const plain = await drag(/Supplier review/);
		expect(plain.draggable).toBe(true);
		const document = new URL(plain.uri);
		expect(document.pathname).toBe("/workspace/browser");
		expect(document.searchParams.get("document")).toBe("review");
	} finally {
		await page.context().close();
	}
});

browserTest("a library retry keeps a document created while the list is pending", async () => {
	const page = await reader();
	const gate = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	const fresh = { ...file, id: "fresh", title: "Vendor audit", updatedAt: new Date().toISOString() };
	let retrying = false;
	await page.route((url) => url.pathname === "/gotham/api/v1/documents", async (route) => {
		if (route.request().method() === "POST") return route.fulfill({ json: fresh });
		if (!retrying) return route.fulfill({ status: 503 });
		started.resolve();
		await gate.promise;
		return route.fulfill({ json: { data: [file] } });
	});
	try {
		await page.reload();
		const results = page.getByRole("region", { name: "Results" });
		const retry = results.getByRole("button", { name: "Retry", exact: true });
		await retry.waitFor();
		retrying = true;
		await retry.click();
		await started.promise;
		await page.getByRole("button", { name: "New document", exact: true }).first().click();
		await page.getByLabel("Title", { exact: true }).fill(fresh.title);
		await page.getByRole("button", { name: "Create", exact: true }).click();
		const title = page.locator(".gx-br-objtitle").filter({ hasText: fresh.title });
		await title.waitFor();
		gate.resolve();
		await retry.waitFor({ state: "detached" });
		await results.getByRole("button", { name: /Supplier review/ }).waitFor();
		expect(await results.getByRole("button", { name: /Vendor audit/ }).count()).toBe(1);
		expect(await title.count()).toBe(1);
	} finally {
		gate.resolve();
		await page.context().close();
	}
});

for (const operation of ["tag", "delete"]) {
	browserTest(`a library retry does not undo a document ${operation}`, async () => {
		const page = await reader();
		const gate = Promise.withResolvers<void>();
		const started = Promise.withResolvers<void>();
		let retrying = false;
		await page.route((url) => url.pathname === "/gotham/api/v1/documents", async (route) => {
			if (route.request().method() === "POST") return route.fulfill({ json: file });
			if (!retrying) return route.fulfill({ status: 503 });
			started.resolve();
			await gate.promise;
			return route.fulfill({ json: { data: [file] } });
		});
		await page.route((url) => url.pathname === "/gotham/api/v1/documents/review", (route) => route.fulfill({ json: { ...file, ...(route.request().method() === "PUT" ? route.request().postDataJSON() : {}) } }));
		try {
			await page.reload();
			const results = page.getByRole("region", { name: "Results" });
			const retry = results.getByRole("button", { name: "Retry", exact: true });
			await retry.waitFor();
			await page.getByRole("button", { name: "New document", exact: true }).first().click();
			await page.getByLabel("Title", { exact: true }).fill(file.title);
			await page.getByRole("button", { name: "Create", exact: true }).click();
			await page.locator(".gx-br-objtitle").waitFor();
			retrying = true;
			await retry.click();
			await started.promise;
			if (operation === "tag") {
				await page.getByRole("tab", { name: /^Tags/ }).click();
				await page.getByRole("button", { name: "Delete annotation", exact: true }).first().click();
				await page.getByRole("button", { name: "Delete annotation", exact: true }).first().waitFor({ state: "visible" });
				await page.waitForFunction(() => document.querySelectorAll(".gx-br-note").length === 1);
			} else {
				await page.getByRole("button", { name: "Actions", exact: true }).last().click();
				await page.getByRole("menuitem", { name: "Delete document", exact: true }).click();
				await page.getByRole("dialog", { name: "Delete document" }).getByRole("button", { name: "Delete document", exact: true }).click();
				await page.getByRole("dialog", { name: "Delete document" }).waitFor({ state: "detached" });
			}
			gate.resolve();
			await retry.waitFor({ state: "detached" });
			expect(await results.getByRole("button", { name: /Supplier review/ }).count()).toBe(operation === "tag" ? 1 : 0);
			expect(await page.locator(".gx-br-note").count()).toBe(operation === "tag" ? 1 : 0);
		} finally {
			gate.resolve();
			await page.context().close();
		}
	});
}

browserTest("opening a document permalink clears filters that hide the requested reader", async () => {
	const other = { ...file, id: "other", title: "Vendor audit" };
	const page = await reader([file, other]);
	await page.route((url) => url.pathname === "/gotham/api/v1/documents/other", (route) => route.fulfill({ json: other }));
	try {
		await page.getByLabel("Keyword", { exact: true }).fill("Supplier");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.getByText("Showing 1 of 2 results").waitFor();
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/browser?document=other");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator(".gx-br-objtitle").filter({ hasText: "Vendor audit" }).waitFor({ timeout: 3000 });
		expect(await page.getByLabel("Keyword", { exact: true }).inputValue()).toBe("");
		expect(new URL(page.url()).searchParams.get("document")).toBe("other");
	} finally {
		await page.context().close();
	}
});

browserTest("the shell New command opens the New document dialog", async () => {
	const page = await reader();
	try {
		await page.locator(".gx-br-objtitle").waitFor();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		const dialog = page.getByRole("dialog", { name: "New document" });
		await dialog.waitFor({ timeout: 3000 });
		expect(await dialog.getByRole("textbox", { name: "Title" }).isVisible()).toBe(true);
	} finally {
		await page.context().close();
	}
});

browserTest("Enter in the document title creates it without submitting composition or body newlines", async () => {
	const page = await reader();
	const writes: unknown[] = [];
	await page.route((url) => url.pathname === "/gotham/api/v1/documents", (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		const data = route.request().postDataJSON();
		writes.push(data);
		return route.fulfill({ json: { ...data, id: "new-document", updatedAt: new Date().toISOString() } });
	});
	try {
		await page.getByRole("button", { name: "New document", exact: true }).first().click();
		const dialog = page.getByRole("dialog", { name: "New document" });
		const title = dialog.getByRole("textbox", { name: "Title" });
		const body = dialog.getByRole("textbox", { name: "Document text" });
		await title.fill("New report");
		await title.evaluate((element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })));
		expect(writes.length).toBe(0);
		await body.fill("First line");
		await body.press("Enter");
		expect(await body.inputValue()).toBe("First line\n");
		expect(writes.length).toBe(0);
		await title.press("Enter");
		await dialog.waitFor({ state: "detached" });
		expect(writes.length).toBe(1);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("New report");
	} finally {
		await page.context().close();
	}
});

browserTest("a document created under a filter opens instead of a stale match", async () => {
	const page = await reader();
	let created = false;
	await page.route((url) => url.pathname === "/gotham/api/v1/documents", async (route) => {
		if (route.request().method() !== "POST") return route.fulfill({ json: { data: created ? [file, { ...file, id: "fresh", title: "Vendor audit" }] : [file] } });
		created = true;
		return route.fulfill({ json: { id: "fresh", title: "Vendor audit", body: "Written now", annotations: [], updatedAt: new Date().toISOString() } });
	});
	try {
		await page.getByLabel("Keyword", { exact: true }).fill("Supplier");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.getByText("Showing 1 of 1 results").waitFor();
		await page.getByRole("button", { name: "New document" }).first().click();
		await page.getByLabel("Title", { exact: true }).fill("Vendor audit");
		await page.getByLabel("Document text", { exact: true }).fill("Written now");
		await page.getByRole("button", { name: "Create", exact: true }).click();
		await page.getByRole("dialog", { name: "New document" }).waitFor({ state: "detached" });
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Vendor audit");
		await page.getByRole("button", { name: /Vendor audit/ }).waitFor();
		expect(await page.getByLabel("Keyword", { exact: true }).inputValue()).toBe("");
	} finally {
		await page.context().close();
	}
});
