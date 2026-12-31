import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_dossier_nested", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "dossier-nested-pass",
	});
	cookie = (await login(server.origin, "admin", "dossier-nested-pass")).cookie;
	const product = await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) });
	expect(product.ok).toBe(true);
}, 240_000);

afterAll(async () => {
	await server?.stop();
});

test("Insert links another dossier and following it navigates to that report", async () => {
	const target = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Referenced report", content: [{ type: "p", spans: [{ text: "Nested content" }] }], objects: [] }),
	}).then((r) => r.json());
	const source = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Main report", content: [{ type: "p", spans: [{ text: "See attached" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(source.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.getByRole("button", { name: "Insert" }).click();
		await page.getByRole("group", { name: "Link a dossier" }).getByRole("button", { name: "Referenced report" }).click();
		await page.getByRole("link", { name: "Referenced report" }).waitFor();
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(source.id)}`).then((r) => r.json());
		expect(JSON.stringify(stored.content)).toContain(`dossier=${target.id}`);
		await page.getByRole("link", { name: "Referenced report" }).click();
		await page.getByText("Nested content").waitFor();
		expect(new URL(page.url()).searchParams.get("dossier")).toBe(target.id);
	} finally {
		await browser.close();
	}
}, 240_000);

test("object mention chips are reachable and activated from the keyboard", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Keyboard mention", content: [{ type: "p", spans: [{ text: "Subject " }, { object: "inv_people/P1", label: "Anja Vold" }, { text: " seen" }] }], objects: ["inv_people/P1"] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const chip = page.getByRole("link", { name: /Anja Vold/ });
		await chip.waitFor();
		await chip.focus();
		expect(await chip.evaluate((el) => document.activeElement === el)).toBe(true);
		await page.keyboard.press("Enter");
		await page.getByRole("heading", { name: "Anja Vold" }).waitFor();
		expect(new URL(page.url()).searchParams.get("object")).toBe("inv_people/P1");
	} finally {
		await browser.close();
	}
}, 240_000);

test("dragging a dossier row into the editor links that dossier in place", async () => {
	const target = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Dropped report", content: [{ type: "p", spans: [{ text: "Dropped content" }] }], objects: [] }),
	}).then((r) => r.json());
	const source = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Receiving report", content: [{ type: "p", spans: [{ text: "Drop target" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(source.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		await page.evaluate((href) => {
			const data = new DataTransfer();
			data.setData("text/uri-list", href);
			const target = document.querySelector(".gx-ds-doc") as HTMLElement;
			const rect = target.getBoundingClientRect();
			const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data, clientX: rect.left + 10, clientY: rect.top + 10 });
			target.dispatchEvent(event);
		}, new URL(`/workspace/dossier?dossier=${target.id}`, server.origin).href);
		await page.getByRole("link", { name: "Dropped report" }).waitFor();
		await page.getByText("Saved", { exact: true }).waitFor();
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(source.id)}`).then((r) => r.json());
		expect(JSON.stringify(stored.content)).toContain(`dossier=${target.id}`);
	} finally {
		await browser.close();
	}
}, 240_000);

test("dropping a saved workspace artifact inserts its titled link at the drop point", async () => {
	const source = await call("/gotham/api/v1/dossiers", {
		method: "POST", body: JSON.stringify({ title: "Field notes", content: [{ type: "p", spans: [{ text: "Drop here" }] }, { type: "p", spans: [{ text: "Keep typing here" }] }] }),
	}).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${source.id}`);
		const editor = page.getByLabel("Dossier text");
		const first = editor.locator("p").first();
		await first.waitFor();
		for (const [kind, path, param] of [["maps", "gaiaHomeApp", "map"], ["graphs", "graph", "graph"], ["decks", "slidesHomeApp", "deck"]]) {
			const title = `Referenced ${param}`;
			const item = await call(`/gotham/api/v1/${kind}`, { method: "POST", body: JSON.stringify({ title }) }).then((r) => r.json());
			const href = `${server.origin}/workspace/${path}?${param}=${encodeURIComponent(item.id)}`;
			await editor.click();
			await page.keyboard.press("ControlOrMeta+End");
			const handled = await first.evaluate((el, url) => {
				const data = new DataTransfer();
				data.setData("text/uri-list", url);
				const rect = el.getBoundingClientRect();
				return !el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data, clientX: rect.left + 1, clientY: rect.top + rect.height / 2 }));
			}, href);
			expect(handled).toBe(true);
			const link = first.getByRole("link", { name: title });
			await link.waitFor();
			expect(await link.getAttribute("href")).toBe(href);
		}
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		await page.reload();
		await first.getByRole("link", { name: "Referenced deck" }).waitFor();
		expect(await first.getByRole("link").count()).toBe(3);
		expect(await editor.locator("p").last().innerText()).toBe("Keep typing here");
	} finally {
		await browser.close();
	}
}, 240_000);

test("hovering a dossier link previews the target title and opening text", async () => {
	const target = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Preview target", content: [{ type: "h1", spans: [] }, { type: "p", spans: [{ text: "Opening findings of the case" }] }], objects: [] }),
	}).then((r) => r.json());
	const source = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Preview source", content: [{ type: "p", spans: [{ text: "Read ", }, { text: "the target", href: new URL(`/workspace/dossier?dossier=${target.id}`, server.origin).href }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		let reads = 0;
		page.on("request", (request) => {
			if (request.method() === "GET" && request.url().endsWith(`/gotham/api/v1/dossiers/${encodeURIComponent(target.id)}`)) reads++;
		});
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(source.id)}`);
		const link = page.getByRole("link", { name: "the target" });
		await link.waitFor();
		expect(await link.getAttribute("title")).toBeNull();
		await link.hover();
		await page.waitForFunction(() => document.querySelector(".gx-ds-doc a")?.getAttribute("title"));
		expect(await link.getAttribute("title")).toBe("Preview target: Opening findings of the case");
		await link.hover();
		expect(reads).toBe(1);
		await page.getByRole("button", { name: "Bold", exact: true }).hover();
		const updated = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(target.id)}`, { method: "PUT", body: JSON.stringify({ content: [{ type: "p", spans: [{ text: "Revised findings" }] }] }) });
		expect(updated.ok).toBe(true);
		await link.hover();
		await page.waitForFunction(() => document.querySelector(".gx-ds-doc a")?.getAttribute("title") === "Preview target: Revised findings", undefined, { timeout: 5000 });
		expect(reads).toBe(2);
		await page.getByRole("button", { name: "Bold", exact: true }).hover();
		await link.hover();
		await page.waitForFunction(() => document.querySelector(".gx-ds-doc a")?.getAttribute("title") === "Preview target: Revised findings", undefined, { timeout: 5000 });
		expect(reads).toBe(3);
		await page.keyboard.press("ControlOrMeta+s");
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(source.id)}`).then((r) => r.json());
		expect(JSON.stringify(stored.content)).not.toContain("Opening findings");
	} finally {
		await browser.close();
	}
}, 240_000);

test("Insert attaches a saved graph and following it opens that graph", async () => {
	const graph = await call("/gotham/api/v1/graphs", {
		method: "POST",
		body: JSON.stringify({ title: "Evidence graph" }),
	}).then((r) => r.json());
	const source = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Attachment host", content: [{ type: "p", spans: [{ text: "Evidence: " }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(source.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.getByRole("button", { name: "Insert" }).click();
		const attach = page.getByRole("group", { name: "Attach" });
		await attach.getByRole("tab", { name: "Graphs" }).click();
		await attach.getByRole("button", { name: "Evidence graph" }).click();
		await page.getByRole("link", { name: "Evidence graph" }).waitFor();
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(source.id)}`).then((r) => r.json());
		expect(JSON.stringify(stored.content)).toContain(`graph=${graph.id}`);
		await page.getByRole("link", { name: "Evidence graph" }).click();
		await page.waitForURL(`**/workspace/graph?graph=${encodeURIComponent(graph.id)}`);
	} finally {
		await browser.close();
	}
}, 240_000);

test("an insert item dismissed with escape cannot still insert while it closes", async () => {
	await call("/gotham/api/v1/dossiers", { method: "POST", body: JSON.stringify({ title: "Closing target", content: [{ type: "p", spans: [] }], objects: [] }) });
	await call("/gotham/api/v1/graphs", { method: "POST", body: JSON.stringify({ title: "Closing graph" }) });
	const host = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Closing host", template: true, content: [{ type: "p", spans: [{ text: "Body" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(host.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.click();
		const open = () => page.getByRole("button", { name: "Insert" }).click();
		const cases: [string, () => Promise<void>][] = [
			["dossier", async () => {
				const item = page.getByRole("group", { name: "Link a dossier" }).getByRole("button", { name: "Closing target" });
				await item.waitFor();
				await page.keyboard.press("Escape");
				await item.evaluate((el) => (el as HTMLElement).click()).catch(() => undefined);
			}],
			["attachment", async () => {
				const attach = page.getByRole("group", { name: "Attach" });
				await attach.getByRole("tab", { name: "Graphs" }).click();
				const item = attach.getByRole("button", { name: "Closing graph" });
				await item.waitFor();
				await page.keyboard.press("Escape");
				await item.evaluate((el) => (el as HTMLElement).click()).catch(() => undefined);
			}],
			["placeholder", async () => {
				const item = page.getByRole("button", { name: "Placeholder", exact: true });
				await item.waitFor();
				await page.keyboard.press("Escape");
				await item.evaluate((el) => (el as HTMLElement).click()).catch(() => undefined);
			}],
		];
		for (const [, run] of cases) {
			await open();
			await run();
			await page.waitForTimeout(300);
			expect(await editor.locator("a").count()).toBe(0);
			expect(await editor.locator(".gx-ds-placeholder").count()).toBe(0);
		}
		expect((await editor.innerText()).trim()).toBe("Body");
		await open();
		await page.getByRole("group", { name: "Link a dossier" }).getByRole("button", { name: "Closing target" }).click();
		await page.getByRole("link", { name: "Closing target" }).waitFor();
		expect(await editor.locator("a").count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("tabbing out of Insert closes it and moves to the adjacent toolbar control", async () => {
	const host = await call("/gotham/api/v1/dossiers", { method: "POST", body: JSON.stringify({ title: "Tab boundary", template: true, content: [{ type: "p", spans: [{ text: "Body" }] }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${host.id}`);
		await page.getByLabel("Dossier text").waitFor();
		for (const width of [1165, 320]) {
			await page.setViewportSize({ width, height: 701 });
			await page.getByRole("button", { name: "Insert" }).click();
			const first = page.getByPlaceholder("Search objects to mention");
			await first.waitFor();
			await first.focus();
			await page.keyboard.press("Shift+Tab");
			expect(await page.getByRole("button", { name: "Add link" }).evaluate((el) => el === document.activeElement)).toBe(true);
			await first.waitFor({ state: "detached" });
			await page.getByRole("button", { name: "Insert" }).click();
			await first.waitFor();
			await first.focus();
			await page.keyboard.press("Tab");
			expect(await page.getByLabel("Search dossiers to link").evaluate((el) => el === document.activeElement)).toBe(true);
			const last = page.getByRole("button", { name: "Placeholder", exact: true });
			await last.focus();
			await page.keyboard.press("Tab");
			expect(await page.getByRole("button", { name: /^Linked objects/ }).evaluate((el) => el === document.activeElement)).toBe(true);
			await last.waitFor({ state: "detached" });
		}
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then tab or shift+tab leaves the closing insert popover in toolbar order", async () => {
	const host = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Tab order host", content: [{ type: "p", spans: [{ text: "Body" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(host.id)}`);
		await page.getByLabel("Dossier text").waitFor();
		const field = page.getByPlaceholder("Search objects to mention");
		const focused = () => page.evaluate(() => {
			const el = document.activeElement as HTMLElement;
			const popover = document.querySelector(".bp6-popover");
			return { inside: !!el.closest(".gx-ds-insert") || !!popover?.contains(el), label: el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "" };
		});
		for (const width of [1165, 320]) {
			await page.setViewportSize({ width, height: 701 });
			for (let round = 0; round < 8; round++) {
				for (const [keys, expected] of [[["Tab"], /^Activity$/], [["Shift+Tab"], /^Add link$/], [["Tab", "Tab"], /^Linked objects/]] as [string[], RegExp][]) {
					await page.getByRole("button", { name: "Insert" }).click();
					await field.waitFor();
					await page.keyboard.press("Escape");
					for (const key of keys) await page.keyboard.press(key);
					const now = await focused();
					expect(now.inside).toBe(false);
					expect(now.label).toMatch(expected);
					await field.waitFor({ state: "detached" });
				}
			}
		}
		await page.getByRole("button", { name: "Insert" }).click();
		await field.waitFor();
		const composing = await field.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true })));
		expect(composing).toBe(true);
		expect(await field.isVisible()).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Insert" }).click();
		await field.fill("An");
		expect(await field.inputValue()).toBe("An");
		await field.fill("");
		await page.keyboard.down("Space");
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		expect(await page.getByRole("button", { name: "Insert" }).getAttribute("aria-pressed")).toBe("false");
		await field.waitFor({ state: "detached" });
		const trigger = page.getByRole("button", { name: "Insert" });
		expect(await trigger.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Space");
		await field.waitFor();
		expect(await trigger.getAttribute("aria-pressed")).toBe("true");
	} finally {
		await browser.close();
	}
}, 240_000);
