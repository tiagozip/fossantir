import { expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const room = { id: "general", name: "General", kind: "channel" };
const root = { id: "note", channel: room.id, text: "Review this note", author: "alex", createdAt: "2025-06-01T10:00:00Z", pinned: true };
const attachment = { id: "file", name: "notes.txt", type: "text/plain", size: 4 };
const origin = "http://localhost:8931";

const fonts = `@font-face{font-family:source-sans-pro;font-weight:400;src:url(/font400) format("woff2")}@font-face{font-family:source-sans-pro;font-weight:600;src:url(/font600) format("woff2")}@font-face{font-family:source-sans-pro;font-weight:700;src:url(/font700) format("woff2")}`;
const fontPaths: Record<string, string> = {
	"/font400": join(import.meta.dir, "../../bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2"),
	"/font600": join(import.meta.dir, "../../bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2"),
	"/font700": join(import.meta.dir, "../../bundles/frontend/9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885.woff2"),
};

const withChat = async (run: (page: Page) => Promise<void>, viewport?: { width: number; height: number }) => {
	const build = await Bun.build({
		entrypoints: [join(import.meta.dir, "../../web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	expect(build.success).toBe(true);
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Missing browser bundle");
	const js = await bundle.text();
	const ownCss = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const blueprint = await Bun.file(join(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const css = fonts + blueprint + (ownCss ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("**/*", async (route) => {
			const { pathname } = new URL(route.request().url());
			if (pathname === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>' });
			if (pathname === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (pathname === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (pathname in fontPaths) return route.fulfill({ contentType: "font/woff2", path: fontPaths[pathname] });
			if (pathname === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [room] } });
			if (pathname === "/gotham/api/v1/messages") return route.fulfill({ json: route.request().method() === "POST" ? { ...root, ...route.request().postDataJSON(), id: "reply" } : { data: [root] } });
			if (pathname === "/gotham/api/chat/files") return route.fulfill({ json: attachment });
			if (pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "alex", initials: "AX", displayName: "Alex" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		await page.getByText(root.text, { exact: true }).waitFor({ timeout: 45000 }).catch(async (error) => {
			throw new Error(`${error.message}\n${errors.join("\n")}\n${await page.locator("body").textContent()}`);
		});
		const loaded = await page.evaluate(async () => {
			const faces = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)));
			return faces.every((matches) => matches.some((face) => face.status === "loaded"));
		});
		expect(loaded).toBe(true);
		await run(page);
	} finally {
		await browser.close();
	}
};

test("dropping a file into a thread attaches it to the reply, not the room", () =>
	withChat(async (page) => {
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Reply in thread", { exact: true }).last().click({ timeout: 5000 });
		const thread = page.locator(".gx-ch-thread");
		await thread.waitFor();
		const transfer = await page.evaluateHandle(() => {
			const dt = new DataTransfer();
			dt.items.add(new File(["note"], "notes.txt", { type: "text/plain" }));
			return dt;
		});
		const accepted = await thread.evaluate((target, dataTransfer) => !target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer })), transfer);
		expect(accepted).toBe(true);
		await thread.dispatchEvent("drop", { dataTransfer: transfer });
		await thread.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		expect(await page.getByRole("region", { name: "Messages" }).getByRole("button", { name: "Remove notes.txt" }).count()).toBe(0);
		const sent = page.waitForRequest((r) => r.url().endsWith("/gotham/api/v1/messages") && r.method() === "POST");
		await thread.getByRole("button", { name: "Send", exact: true }).click();
		expect((await sent).postDataJSON()).toMatchObject({ channel: room.id, parentId: root.id, files: [attachment] });
	}));

test("editing a thread root opens only the editor where the action was invoked", () =>
	withChat(async (page) => {
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Reply in thread", { exact: true }).last().click();
		const thread = page.locator(".gx-ch-thread");
		await thread.waitFor();
		await thread.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Edit message", { exact: true }).last().click();
		const editor = page.getByRole("textbox", { name: "Edit message", exact: true });
		expect(await editor.count()).toBe(1);
		expect(await thread.getByRole("textbox", { name: "Edit message", exact: true }).count()).toBe(1);
		await editor.fill("Draft in thread");
		await editor.press("Escape");
		await page.getByRole("region", { name: "Messages" }).getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Edit message", { exact: true }).last().click();
		expect(await editor.count()).toBe(1);
		expect(await page.getByRole("region", { name: "Messages" }).getByRole("textbox", { name: "Edit message", exact: true }).count()).toBe(1);
	}));

test("ArrowUp edits the last authored thread reply without choosing a system event", () =>
	withChat(async (page) => {
		const reply = { ...root, id: "thread-reply", text: "My latest reply", parentId: root.id };
		const system = { ...root, id: "system", text: "", system: "joined", subject: "ben", createdAt: "2025-06-01T10:01:00Z" };
		await page.route("**/gotham/api/v1/messages", (route) => route.request().method() === "GET"
			? route.fulfill({ json: { data: [root, reply, system] } }) : route.fallback());
		await page.reload();
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Reply in thread", { exact: true }).last().click();
		const thread = page.locator(".gx-ch-thread");
		await thread.getByText(reply.text, { exact: true }).waitFor();
		await thread.getByRole("textbox", { name: "Message", exact: true }).press("ArrowUp");
		const editor = thread.getByRole("textbox", { name: "Edit message", exact: true });
		await editor.waitFor();
		expect(await editor.inputValue()).toBe(reply.text);
		expect(await page.getByRole("region", { name: "Messages" }).getByRole("textbox", { name: "Edit message", exact: true }).count()).toBe(0);
		await editor.press("Escape");
		await page.getByRole("region", { name: "Messages" }).getByRole("textbox", { name: "Message", exact: true }).press("ArrowUp");
		const roomEditor = page.getByRole("region", { name: "Messages" }).getByRole("textbox", { name: "Edit message", exact: true });
		await roomEditor.waitFor();
		expect(await roomEditor.inputValue()).toBe(root.text);
	}));

test("dropping a workspace artifact opens a share confirmation dialog", () =>
	withChat(async (page) => {
		const roomPanel = page.getByRole("region", { name: "Messages" });
		const draft = roomPanel.getByRole("textbox", { name: "Message", exact: true });
		const deckUrl = `${origin}/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.paraguay`;
		let attempts = 0;
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: { ana: { id: "ana", username: "ana", displayName: "Ana", initials: "AA" } } } }));
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { id: "paraguay", title: "Paraguay investigation", owner: "ana", classification: "Internal" } }));
		await page.route("**/gotham/api/v1/messages", (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...root, ...route.request().postDataJSON(), id: "shared" } });
		});
		const drop = (href: string) => roomPanel.evaluate((el, url) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("text/uri-list", url);
			el.dispatchEvent(new DragEvent("dragover", { dataTransfer, cancelable: true, bubbles: true }));
			el.dispatchEvent(new DragEvent("drop", { dataTransfer, cancelable: true, bubbles: true }));
		}, href);
		await draft.fill("Existing draft");
		await drop("https://outside.example/workspace/slidesHomeApp?deck=other");
		expect(await page.getByRole("dialog", { name: /Share 1/ }).count()).toBe(0);
		await roomPanel.evaluate((el, url) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", url);
			el.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, cancelable: true, bubbles: true }));
		}, deckUrl);
		await roomPanel.getByText("DROP HERE").waitFor();
		await drop(deckUrl);
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		await dialog.getByText("Paraguay investigation").waitFor();
		await dialog.getByText("Internal", { exact: true }).waitFor();
		await dialog.getByText("by Ana", { exact: true }).waitFor();
		await dialog.getByText("Preview is").waitFor();
		await dialog.getByRole("button", { name: "Share", exact: true }).click({ trial: true });
		const capturePath = process.env.CHAT_SHARE_CAPTURE;
		if (capturePath) {
			await page.mouse.move(0, 0);
			await writeFile(capturePath, await dialog.screenshot({ animations: "disabled" }), { flag: "wx" });
		}
		const footerGeometry = await dialog.evaluate((el) => {
			const box = el.getBoundingClientRect();
			const buttons = [...el.querySelectorAll<HTMLButtonElement>(".bp6-dialog-footer button")];
			const field = el.querySelector("textarea")?.getBoundingClientRect();
			const preview = el.querySelector(".gx-ch-share-preview")?.getBoundingClientRect();
			const card = el.querySelector(".gx-ch-share-card")?.getBoundingClientRect();
			const closeIcon = el.querySelector(".bp6-dialog-close-button .bp6-icon");
			const footer = el.querySelector(".bp6-dialog-footer");
			return { footerBorderTop: footer ? getComputedStyle(footer).borderTopWidth : undefined, previewWidth: preview?.width, previewHeight: preview?.height, previewInset: preview && card ? Math.round(preview.top - card.top) : undefined, width: box.width, height: box.height, headerHeight: el.querySelector(".bp6-dialog-header")?.getBoundingClientRect().height, closeTransform: closeIcon ? getComputedStyle(closeIcon).transform : undefined, fieldTop: field ? Math.round(field.top - box.top) : undefined, fieldHeight: field?.height, actions: buttons.map((button) => {
				const rect = button.getBoundingClientRect();
				return { text: button.textContent, right: Math.round(box.right - rect.right), top: Math.round(rect.top - box.top), width: rect.width, height: rect.height };
			}) };
		});
		expect(footerGeometry).toMatchObject({ previewWidth: 128, previewHeight: 98, previewInset: 11, width: 550, headerHeight: 42, closeTransform: "matrix(1, 0, 0, 1, -3, 0)", fieldTop: 94, fieldHeight: 46, footerBorderTop: "0px", actions: [{ text: "Cancel", top: 341, width: 68, height: 30 }, { text: "Share", right: 23, top: 341, width: 57, height: 30 }] });
		expect(await draft.inputValue()).toBe("Existing draft");
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await dialog.waitFor({ state: "detached" });
		expect(attempts).toBe(0);
		await drop(deckUrl);
		await dialog.getByRole("textbox", { name: "Message (Optional)" }).fill("Grouped findings");
		await dialog.getByRole("button", { name: "Share", exact: true }).click();
		await dialog.getByRole("alert").getByText("Could not share attachment. Try again.").waitFor();
		const posted = page.waitForRequest((r) => r.url().endsWith("/v1/messages") && r.method() === "POST");
		await dialog.getByRole("button", { name: "Share", exact: true }).click();
		expect((await posted).postDataJSON()).toMatchObject({ channel: room.id, text: `Grouped findings\n${deckUrl}` });
		await dialog.waitFor({ state: "detached" });
		expect(await draft.inputValue()).toBe("Existing draft");
	}));

test("leaving the Europa room while dragging clears the share target without opening a dialog", () =>
	withChat(async (page) => {
		await page.goto(`${origin}/workspace/gothamChatApp?appearance=europa`);
		const panel = page.getByRole("region", { name: "Messages" });
		const overlay = panel.getByText("DROP HERE", { exact: true });
		for (const [type, inside] of [["dragover", false], ["dragleave", true], ["dragleave", false]] as const) {
			await panel.evaluate((el, { type, inside }) => {
				const dataTransfer = new DataTransfer();
				dataTransfer.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=paraguay`);
				const relatedTarget = inside ? el.querySelector("header") : document.body;
				el.dispatchEvent(new DragEvent(type, { dataTransfer, relatedTarget, bubbles: true, cancelable: true }));
			}, { type, inside });
			await overlay.waitFor({ state: type === "dragleave" && !inside ? "detached" : "visible" });
			if (type === "dragover") {
				const capturePath = process.env.CHAT_DROP_CAPTURE;
				if (capturePath) await writeFile(capturePath, await page.screenshot(), { flag: "wx" });
				const style = await overlay.evaluate((el) => {
					const css = getComputedStyle(el);
					const icon = el.querySelector("svg")?.getBoundingClientRect();
					const header = el.parentElement?.querySelector("header")?.getBoundingClientRect();
					return { fontSize: css.fontSize, gap: css.gap, letterSpacing: css.letterSpacing, iconWidth: icon?.width, iconHeight: icon?.height, top: css.top, belowHeader: Boolean(header && el.getBoundingClientRect().top >= header.bottom) };
				});
				expect(style).toMatchObject({ fontSize: "38px", gap: "19px", letterSpacing: "1.4px", iconWidth: 34, iconHeight: 34, top: "74px", belowHeader: true });
			}
		}
		expect(await page.getByRole("dialog", { name: "Share 1 slide deck" }).count()).toBe(0);
	}, { width: 1662, height: 952 }));

test("a pending share cannot be cancelled or posted twice", () =>
	withChat(async (page) => {
		let release: (() => void) | undefined;
		const pending = new Promise<void>((resolve) => { release = resolve; });
		let posts = 0;
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { title: "Paraguay investigation" } }));
		await page.route("**/gotham/api/v1/messages", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			posts++;
			await pending;
			return route.fulfill({ json: { ...root, ...route.request().postDataJSON(), id: "shared" } });
		});
		try {
			const panel = page.getByRole("region", { name: "Messages" });
			await panel.evaluate((el) => {
				const dt = new DataTransfer();
				dt.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=paraguay`);
				el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
			});
			const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
			await dialog.getByText("Paraguay investigation").waitFor();
			const message = dialog.getByRole("textbox", { name: "Message (Optional)" });
			await message.fill("A single share");
			const close = dialog.getByRole("button", { name: "Close", exact: true });
			expect(await close.isVisible()).toBe(true);
			await dialog.getByRole("button", { name: "Share", exact: true }).click();
			await dialog.locator(".bp6-button.bp6-loading").waitFor();
			expect(await close.count()).toBe(0);
			expect(await message.getAttribute("readonly")).not.toBeNull();
			expect(await dialog.getByRole("button", { name: "Cancel", exact: true }).isDisabled()).toBe(true);
			await page.keyboard.press("Escape");
			expect(await dialog.isVisible()).toBe(true);
			await dialog.locator(".bp6-dialog-footer .bp6-intent-primary").dispatchEvent("click");
			expect(posts).toBe(1);
			release?.();
			await dialog.waitFor({ state: "detached" });
			const shared = panel.locator("#gx-msg-shared");
			await shared.getByText("A single share", { exact: false }).waitFor();
			expect(await shared.locator("a.gx-ch-embed").getAttribute("href")).toBe(`${origin}/workspace/slidesHomeApp?deck=paraguay`);
			expect(posts).toBe(1);
		} finally {
			release?.();
		}
	}));

for (const method of ["Escape", "Close"] as const) test(`cancelling an artifact share with ${method} returns keyboard focus to the room composer`, () =>
	withChat(async (page) => {
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { title: "Paraguay investigation" } }));
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.evaluate((el) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=paraguay`);
			el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
		});
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		await dialog.getByText("Paraguay investigation").waitFor();
		if (method === "Close") await dialog.getByRole("button", { name: "Close", exact: true }).click();
		else await dialog.getByRole("textbox", { name: "Message (Optional)" }).press("Escape");
		await dialog.waitFor({ state: "detached" });
		await page.waitForTimeout(350);
		expect(await panel.getByRole("textbox", { name: "Message", exact: true }).evaluate((el) => document.activeElement === el)).toBe(true);
	}));

test("rapid Escape then Tab leaves the closing share overlay", () =>
	withChat(async (page) => {
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { title: "Paraguay investigation" } }));
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.evaluate((el) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=paraguay`);
			el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
		});
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		await dialog.getByText("Paraguay investigation").waitFor();
		await dialog.getByRole("textbox", { name: "Message (Optional)" }).focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		await dialog.waitFor({ state: "detached" });
		expect(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest(".bp6-overlay")))).toBe(false);
	}));

test("successful artifact share leaves keyboard focus in the room", () =>
	withChat(async (page) => {
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { title: "Paraguay investigation" } }));
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.evaluate((el) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=paraguay`);
			el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
		});
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		await dialog.getByText("Paraguay investigation").waitFor();
		await dialog.getByRole("button", { name: "Share", exact: true }).click();
		await dialog.waitFor({ state: "detached" });
		await page.waitForTimeout(350);
		expect(await panel.getByRole("textbox", { name: "Message", exact: true }).evaluate((el) => document.activeElement === el)).toBe(true);
	}));

test("Share can be retried by keyboard after a rejected post", () =>
	withChat(async (page) => {
		let attempts = 0;
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { title: "Paraguay investigation" } }));
		await page.route("**/gotham/api/v1/messages", (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...root, ...route.request().postDataJSON(), id: "shared" } });
		});
		await page.getByRole("region", { name: "Messages" }).evaluate((el) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=paraguay`);
			el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
		});
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		await dialog.getByText("Paraguay investigation").waitFor();
		const share = dialog.getByRole("button", { name: "Share", exact: true });
		await share.focus();
		await page.keyboard.press("Enter");
		await dialog.getByRole("alert").getByText("Could not share attachment. Try again.").waitFor();
		expect(await share.evaluate((button) => document.activeElement === button)).toBe(true);
		await page.keyboard.press("Enter");
		await dialog.waitFor({ state: "detached" });
		expect(attempts).toBe(2);
	}));

test("a rejected Share preserves focus moved to the optional message", () =>
	withChat(async (page) => {
		let release: (() => void) | undefined;
		const pending = new Promise<void>((resolve) => { release = resolve; });
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { title: "Paraguay investigation" } }));
		await page.route("**/gotham/api/v1/messages", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			await pending;
			return route.fulfill({ status: 503, json: { error: "Unavailable" } });
		});
		try {
			await page.getByRole("region", { name: "Messages" }).evaluate((el) => {
				const dt = new DataTransfer();
				dt.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=paraguay`);
				el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
			});
			const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
			await dialog.getByText("Paraguay investigation").waitFor();
			const share = dialog.getByRole("button", { name: "Share", exact: true });
			await share.focus();
			await page.keyboard.press("Enter");
			await dialog.locator(".bp6-button.bp6-loading").waitFor();
			const message = dialog.getByRole("textbox", { name: "Message (Optional)" });
			await message.focus();
			release?.();
			await dialog.getByRole("alert").getByText("Could not share attachment. Try again.").waitFor();
			expect(await message.evaluate((input) => document.activeElement === input)).toBe(true);
			await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		} finally {
			release?.();
		}
	}));

test("dragging a real workspace hyperlink into a room opens the share confirmation", () =>
	withChat(async (page) => {
		const deckUrl = `${origin}/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.paraguay`;
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { id: "paraguay", title: "Paraguay investigation", owner: "Ana" } }));
		await page.evaluate((href) => {
			const link = document.createElement("a");
			link.href = href;
			link.textContent = "Drag deck";
			link.style.cssText = "position:fixed;top:4px;left:4px;z-index:9999";
			document.body.append(link);
		}, deckUrl);
		await page.getByRole("link", { name: "Drag deck" }).dragTo(page.getByRole("region", { name: "Messages" }));
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		await dialog.getByText("Paraguay investigation").waitFor();
		await dialog.getByRole("button", { name: "Cancel" }).click();
	}));

test("dropping an object link resolves the shared object before sending", () =>
	withChat(async (page) => {
		const objectUrl = `${origin}/workspace/dossier?object=Vehicle/V-101`;
		await page.route("**/api/v2/ontologies/fossantir/objects/Vehicle/V-101", (route) => route.fulfill({ json: { __apiName: "Vehicle", __primaryKey: "V-101", __title: "Blue sedan" } }));
		await page.getByRole("region", { name: "Messages" }).evaluate((el, url) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", url);
			el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
		}, objectUrl);
		const dialog = page.getByRole("dialog", { name: "Share 1 object" });
		await dialog.getByText("Blue sedan").waitFor();
		await dialog.getByText("Vehicle", { exact: true }).waitFor();
		await dialog.getByRole("textbox", { name: "Message (Optional)" }).fill("Check this object");
		const posted = page.waitForRequest((r) => r.url().endsWith("/v1/messages") && r.method() === "POST");
		await dialog.getByRole("button", { name: "Share", exact: true }).click();
		expect((await posted).postDataJSON()).toMatchObject({ channel: room.id, text: `Check this object\n${objectUrl}` });
	}));

test("object share retries a failed metadata read without losing the optional message", () =>
	withChat(async (page) => {
		const objectUrl = `${origin}/workspace/dossier?object=Vehicle/V-101`;
		let attempts = 0;
		let posts = 0;
		await page.route("**/api/v2/ontologies/fossantir/objects/Vehicle/V-101", (route) => {
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { __apiName: "Vehicle", __primaryKey: "V-101", __title: "Blue sedan" } });
		});
		await page.route("**/gotham/api/v1/messages", (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			posts++;
			return route.fulfill({ json: { ...root, ...route.request().postDataJSON(), id: "object-share" } });
		});
		await page.getByRole("region", { name: "Messages" }).evaluate((el, url) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", url);
			el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
		}, objectUrl);
		const dialog = page.getByRole("dialog", { name: "Share 1 object" });
		const message = dialog.getByRole("textbox", { name: "Message (Optional)" });
		await message.fill("Retain this note");
		await dialog.getByRole("alert").getByText("Could not load attachment details.").waitFor();
		expect(await dialog.getByRole("button", { name: "Share", exact: true }).isDisabled()).toBe(true);
		expect(posts).toBe(0);
		await dialog.getByRole("button", { name: "Try again" }).click();
		await dialog.getByText("Blue sedan").waitFor();
		expect(attempts).toBe(2);
		expect(await message.inputValue()).toBe("Retain this note");
		const posted = page.waitForRequest((r) => r.url().endsWith("/v1/messages") && r.method() === "POST");
		await dialog.getByRole("button", { name: "Share", exact: true }).click();
		expect((await posted).postDataJSON()).toMatchObject({ text: `Retain this note\n${objectUrl}` });
		expect(posts).toBe(1);
	}));

test("another artifact drop does not replace an open share draft", () =>
	withChat(async (page) => {
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { id: "paraguay", title: "Paraguay investigation" } }));
		const panel = page.getByRole("region", { name: "Messages" });
		const drop = (url: string) => panel.evaluate((el, value) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", value);
			el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
		}, url);
		await drop(`${origin}/workspace/slidesHomeApp?deck=paraguay`);
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		await dialog.getByText("Paraguay investigation").waitFor();
		const message = dialog.getByRole("textbox", { name: "Message (Optional)" });
		await message.fill("In-progress text");
		await drop(`${origin}/workspace/browser?document=other`);
		expect(await message.inputValue()).toBe("In-progress text");
		expect(await dialog.getByText("Paraguay investigation").count()).toBe(1);
	}));

test("share confirmation Escape cancels without touching the draft", () =>
	withChat(async (page) => {
		const deckUrl = `${origin}/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.paraguay`;
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { id: "paraguay", title: "Paraguay investigation" } }));
		const panel = page.getByRole("region", { name: "Messages" });
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		await draft.fill("Room draft");
		await panel.evaluate((el, url) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", url);
			el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
		}, deckUrl);
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		await dialog.getByText("Paraguay investigation").waitFor();
		await dialog.getByRole("textbox", { name: "Message (Optional)" }).fill("Discard this");
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });
		expect(await draft.inputValue()).toBe("Room draft");
	}));

test("share confirmation does not send while artifact metadata is unavailable", () =>
	withChat(async (page) => {
		const deckUrl = `${origin}/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.paraguay`;
		let attempts = 0;
		await page.route("**/gotham/api/v1/decks/*", (route) => {
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { id: "paraguay", title: "Paraguay investigation" } });
		});
		await page.getByRole("region", { name: "Messages" }).evaluate((el, url) => {
			const dt = new DataTransfer();
			dt.setData("text/uri-list", url);
			el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
		}, deckUrl);
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		await dialog.getByRole("alert").getByText("Could not load attachment details.").waitFor();
		expect(await dialog.getByRole("button", { name: "Share", exact: true }).isDisabled()).toBe(true);
		expect(await dialog.getByText("Attachment unavailable", { exact: true }).count()).toBe(1);
		expect(await dialog.getByText("Loading attachment…", { exact: true }).count()).toBe(0);
		const retry = dialog.getByRole("button", { name: "Try again" });
		await retry.focus();
		await page.keyboard.press("Enter");
		await dialog.getByText("Paraguay investigation").waitFor();
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Message (Optional)");
		expect(await dialog.getByRole("button", { name: "Share", exact: true }).isDisabled()).toBe(false);
		expect(attempts).toBe(2);
	}));

test("choosing a pin reveals it when the room search excludes it", () =>
	withChat(async (page) => {
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.getByRole("button", { name: "Search messages", exact: true }).click();
		await panel.getByRole("textbox", { name: "Search messages" }).fill("no match");
		await panel.getByText("No matching messages").waitFor();
		await panel.getByRole("button", { name: "Pinned messages" }).click();
		await page.locator(".gx-ch-pin").getByText(root.text).click();
		await panel.locator(`#gx-msg-${root.id}`).getByText(root.text).waitFor({ timeout: 5000 });
		expect(await panel.getByText("No matching messages").count()).toBe(0);
	}));

test("a rejected send keeps the text and attachment for retry", () =>
	withChat(async (page) => {
		let attempts = 0;
		const bodies: unknown[] = [];
		await page.route("**/gotham/api/v1/messages", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			bodies.push(route.request().postDataJSON());
			attempts += 1;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...root, ...route.request().postDataJSON(), id: "sent" } });
		});
		const roomPanel = page.getByRole("region", { name: "Messages" });
		const draft = roomPanel.getByRole("textbox", { name: "Message", exact: true });
		await draft.fill("Notes for review");
		await roomPanel.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		await roomPanel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		const rejected = page.waitForResponse((r) => r.url().endsWith("/messages") && r.status() === 503);
		await roomPanel.getByRole("button", { name: "Send", exact: true }).click();
		await rejected;
		await roomPanel.getByRole("button", { name: "Remove notes.txt" }).waitFor({ timeout: 5000 });
		expect(await draft.inputValue()).toBe("Notes for review");
		const sent = page.waitForRequest((r) => r.url().endsWith("/messages") && r.method() === "POST");
		await roomPanel.getByRole("button", { name: "Send", exact: true }).click();
		await sent;
		expect(bodies).toHaveLength(2);
		expect(bodies[1]).toEqual(bodies[0]);
	}));

test("a channel can be added to and removed from favorites, and the choice survives reload", () =>
	withChat(async (page) => {
		let stored: string[] = [];
		const writes: unknown[] = [];
		await page.route("**/gotham/api/users/me/prefs", async (route) => {
			if (route.request().method() === "PUT") {
				const body = route.request().postDataJSON();
				writes.push(body);
				stored = body.channelFavorites ?? stored;
			}
			return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {}, channelFavorites: stored } });
		});
		await page.reload();
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Add to favorites", { exact: true }).click();
		const favorites = side.getByRole("button", { name: "Favorites" });
		await favorites.waitFor();
		expect(await favorites.evaluate((el) => [getComputedStyle(el.parentElement ?? el).paddingLeft, getComputedStyle(el).gap, getComputedStyle(el).fontSize])).toEqual(["11px", "11px", "12px"]);
		expect(writes).toContainEqual({ channelFavorites: [room.id] });
		expect(await side.getByRole("button", { name: "General" }).count()).toBe(1);
		await page.reload();
		await favorites.waitFor();
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		await page.locator(".gx-ch-multiview").waitFor();
		expect(await favorites.evaluate((el) => getComputedStyle(el.parentElement ?? el).paddingBottom)).toBe("1px");
		expect(await favorites.getAttribute("aria-expanded")).toBe("true");
		await favorites.press("Enter");
		await side.getByRole("button", { name: "General" }).waitFor({ state: "hidden" });
		expect(await favorites.getAttribute("aria-expanded")).toBe("false");
		await favorites.press("Enter");
		await side.getByRole("button", { name: "General" }).waitFor();
		expect(await favorites.getAttribute("aria-expanded")).toBe("true");
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Remove from favorites", { exact: true }).click();
		await side.getByRole("button", { name: "Favorites" }).waitFor({ state: "detached" });
		expect(stored).toEqual([]);
	}));

test("a rejected favorite update restores the channel row and can be retried", () =>
	withChat(async (page) => {
		let attempts = 0;
		await page.route("**/gotham/api/users/me/prefs", async (route) => {
			if (route.request().method() !== "PUT" || !route.request().postDataJSON().channelFavorites) return route.fallback();
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { channelFavorites: [room.id] } });
		});
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Add to favorites", { exact: true }).click();
		await side.getByRole("alert").getByText("Could not update favorites. Try again.").waitFor();
		expect(await side.getByRole("button", { name: "Favorites" }).count()).toBe(0);
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Add to favorites", { exact: true }).click();
		await side.getByRole("button", { name: "Favorites" }).waitFor();
		expect(attempts).toBe(2);
		expect(await side.getByRole("alert").count()).toBe(0);
	}));

test("switching channels from a message link does not reopen the old room on reload", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room, second] } }));
		await page.goto(`${origin}/workspace/gothamChatApp?channel=${room.id}&message=${root.id}&appearance=europa&custom=kept`);
		await page.getByText(root.text, { exact: true }).waitFor();
		await page.locator(".gx-ch-side").getByRole("button", { name: "Operations" }).click();
		await page.waitForURL(`**/workspace/gothamChatApp?channel=${second.id}&appearance=europa&custom=kept`);
		await page.reload();
		await page.locator(".gx-ch-title").getByText("Operations").waitFor();
		expect(new URL(page.url()).searchParams.has("message")).toBe(false);
		expect(new URL(page.url()).searchParams.get("appearance")).toBe("europa");
		expect(new URL(page.url()).searchParams.get("custom")).toBe("kept");
	}));

test("a message-only permalink resolves its target after initial room selection", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		const target = { ...root, id: "target", channel: second.id, text: "Target in operations" };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room, second] } }));
		await page.route("**/gotham/api/v1/messages", async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 120));
			return route.fulfill({ json: { data: [root, target] } });
		});
		await page.goto(`${origin}/workspace/gothamChatApp?message=target&appearance=europa`);
		await page.getByText(target.text, { exact: true }).waitFor({ timeout: 5000 });
		expect(new URL(page.url()).searchParams.get("channel")).toBe("operations");
		expect(await page.locator(".gx-ch-title").textContent()).toContain("Operations");
	}));

test("starting a direct message from a message permalink clears the old target", () =>
	withChat(async (page) => {
		const person = { id: "ben", username: "ben", displayName: "Ben Smith", initials: "BS" };
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [person] } }));
		await page.route("**/gotham/api/v1/channels", (route) => route.request().method() === "POST"
			? route.fulfill({ json: { ...route.request().postDataJSON(), id: "dm-ben" } }) : route.fallback());
		await page.goto(`${origin}/workspace/gothamChatApp?channel=${room.id}&message=${root.id}&appearance=europa&custom=kept`);
		await page.getByText(root.text, { exact: true }).waitFor();
		await page.getByRole("button", { name: "New direct message", exact: true }).click();
		await page.getByRole("combobox", { name: "Message a person" }).fill("Ben");
		await page.getByRole("option").filter({ hasText: "Ben Smith" }).click();
		await page.waitForFunction(() => new URL(location.href).searchParams.get("channel") === "dm-ben");
		const query = new URL(page.url()).searchParams;
		expect(query.has("message")).toBe(false);
		expect(query.get("appearance")).toBe("europa");
		expect(query.get("custom")).toBe("kept");
	}));

test("a quoted reply retains its target if sending fails", () =>
	withChat(async (page) => {
		let attempts = 0;
		const requests: unknown[] = [];
		await page.route("**/gotham/api/v1/messages", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			attempts++;
			requests.push(route.request().postDataJSON());
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...root, ...route.request().postDataJSON(), id: "reply" } });
		});
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Quote reply", { exact: true }).last().click();
		const panel = page.getByRole("region", { name: "Messages" });
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		await draft.fill("Reply draft");
		await draft.press("Enter");
		await panel.getByRole("button", { name: "Cancel reply" }).waitFor();
		await panel.getByRole("alert").getByText("Could not send message. Try again.").waitFor();
		expect(await draft.inputValue()).toBe("Reply draft");
		await draft.press("Enter");
		await panel.getByRole("button", { name: "Cancel reply" }).waitFor({ state: "detached" });
		expect(requests).toHaveLength(2);
		expect(requests[1]).toMatchObject({ text: "Reply draft", replyTo: root.id });
	}));

test("a failed direct message creation preserves the chosen person for retry", () =>
	withChat(async (page) => {
		const person = { id: "ben", username: "ben", displayName: "Ben Smith", initials: "BS", email: "ben@example.test" };
		let attempts = 0;
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [person] } }));
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: { ben: person } } }));
		await page.route("**/gotham/api/v1/channels", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...route.request().postDataJSON(), id: "dm-ben" } });
		});
		await page.getByRole("button", { name: "New direct message" }).last().click();
		await page.getByRole("combobox", { name: "Message a person" }).fill("Ben");
		await page.getByText("Ben Smith", { exact: true }).last().click();
		const alert = page.getByRole("alert");
		await alert.getByText("Could not start message with Ben Smith.").waitFor();
		await alert.getByRole("button", { name: "Try again" }).click();
		await page.locator(".gx-ch-title").getByText("Ben Smith").waitFor();
		expect(attempts).toBe(2);
	}));

test("starting a self direct message does not reuse a conversation with another person", () =>
	withChat(async (page) => {
		const self = { id: "alex", username: "alex", displayName: "Alex", initials: "AX" };
		const other = { ...room, id: "dm-ben", kind: "dm", name: "Ben Smith", members: [self.id, "ben"] };
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [self] } }));
		await page.route("**/gotham/api/v1/channels", (route) => {
			if (route.request().method() !== "POST") return route.fulfill({ json: { data: [room, other] } });
			return route.fulfill({ json: { ...route.request().postDataJSON(), id: "dm-alex", members: [self.id] } });
		});
		await page.reload();
		await page.getByRole("button", { name: "Ben Smith", exact: true }).waitFor();
		await page.getByRole("button", { name: "New direct message", exact: true }).click();
		await page.getByRole("combobox", { name: "Message a person" }).fill("Alex");
		await page.getByRole("option").filter({ hasText: "Alex" }).click();
		await page.waitForFunction(() => new URL(location.href).searchParams.get("channel") === "dm-alex");
		expect(await page.locator(".gx-ch-head-sub").textContent()).toContain("1 member");
		expect(new URL(page.url()).searchParams.get("channel")).toBe("dm-alex");
		expect(await page.getByRole("button", { name: "Ben Smith", exact: true }).getAttribute("aria-current")).toBeNull();
	}));

test("starting a direct message in multi-view opens it alongside the current rooms", () =>
	withChat(async (page) => {
		const person = { id: "ben", username: "ben", displayName: "Ben Smith", initials: "BS", email: "ben@example.test" };
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [person] } }));
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: { ben: person } } }));
		let creates = 0;
		await page.route("**/gotham/api/v1/channels", (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			creates++;
			return route.fulfill({ json: { ...route.request().postDataJSON(), id: "dm-ben" } });
		});
		await page.getByRole("main").getByRole("button", { name: "View", exact: true }).click();
		await page.getByText("Multi-view", { exact: true }).click();
		await page.getByRole("button", { name: "New direct message", exact: true }).click();
		await page.getByRole("combobox", { name: "Message a person" }).fill("Ben");
		await page.getByText("Ben Smith", { exact: true }).last().click();
		await page.getByRole("region", { name: "Ben Smith", exact: true }).waitFor({ timeout: 5000 });
		expect(await page.getByRole("region", { name: "General", exact: true }).isVisible()).toBe(true);
		expect(await page.getByRole("button", { name: "Ben Smith", exact: true }).getAttribute("aria-pressed")).toBe("true");
		await page.getByRole("button", { name: "Remove Ben Smith from multi-view" }).click();
		await page.getByRole("region", { name: "Ben Smith", exact: true }).waitFor({ state: "detached" });
		await page.getByRole("button", { name: "New direct message", exact: true }).click();
		await page.getByRole("combobox", { name: "Message a person" }).fill("Ben");
		await page.getByRole("option").filter({ hasText: "Ben Smith" }).click();
		await page.getByRole("region", { name: "Ben Smith", exact: true }).waitFor();
		expect(creates).toBe(1);
		expect(await page.getByText("Displaying 2 channels").isVisible()).toBe(true);
	}));

test("a failed archive action preserves the room and can be retried", () =>
	withChat(async (page) => {
		let attempts = 0;
		await page.route(`**/gotham/api/v1/channels/${room.id}`, async (route) => {
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...room, ...route.request().postDataJSON() } });
		});
		await page.locator(".gx-ch-side").getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Archive channel", { exact: true }).last().click();
		const alert = page.getByRole("alert");
		await alert.getByText("Could not archive General.").waitFor();
		expect(await page.getByRole("textbox", { name: "Message", exact: true }).count()).toBe(1);
		await alert.getByRole("button", { name: "Try again" }).click();
		await page.getByText("This channel is archived.", { exact: false }).waitFor();
		expect(attempts).toBe(2);
	}));

test("failed channel deletion keeps the room and allows retry", () =>
	withChat(async (page) => {
		let attempts = 0;
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [{ ...room, createdBy: "alex" }, { id: "backup", name: "Backup", kind: "channel" }] } }));
		await page.route(`**/gotham/api/v1/channels/${room.id}`, (route) => {
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { status: 204, body: "" });
		});
		await page.reload();
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Delete channel", { exact: true }).last().click();
		const confirm = page.getByText("Delete General for everyone?", { exact: false });
		await confirm.waitFor();
		await page.getByRole("button", { name: "Cancel" }).click();
		await confirm.waitFor({ state: "hidden" });
		expect(attempts).toBe(0);
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Delete channel", { exact: true }).last().click();
		await page.getByRole("button", { name: "Delete channel" }).click();
		const alert = page.getByRole("alert");
		await alert.getByText("Could not delete General.").waitFor();
		await confirm.waitFor({ state: "hidden" });
		expect(await side.getByRole("button", { name: "General" }).count()).toBe(1);
		await alert.getByRole("button", { name: "Try again" }).click();
		await side.getByRole("button", { name: "General" }).waitFor({ state: "detached" });
		expect(attempts).toBe(2);
	}));

test("a failed visibility change keeps the room unchanged and can be retried", () =>
	withChat(async (page) => {
		let attempts = 0;
		const bodies: unknown[] = [];
		await page.route(`**/gotham/api/v1/channels/${room.id}`, (route) => {
			attempts++;
			bodies.push(route.request().postDataJSON());
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...room, ...route.request().postDataJSON() } });
		});
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Make private", { exact: true }).last().click();
		const alert = page.getByRole("alert");
		await alert.getByText("Could not make General private.").waitFor();
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Make private", { exact: true }).last().waitFor();
		await page.getByText("Make private", { exact: true }).last().focus();
		await page.keyboard.press("Escape");
		await page.locator(".bp6-context-menu-backdrop").waitFor({ state: "detached" });
		await alert.getByRole("button", { name: "Try again" }).click();
		await alert.waitFor({ state: "detached" });
		expect(attempts).toBe(2);
		expect(bodies.map((body) => (body as { private: boolean }).private)).toEqual([true, true]);
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Make public", { exact: true }).last().waitFor();
	}));

test("Edit > New channel reopens a collapsed sidebar and closed section", () =>
	withChat(async (page) => {
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "Channels" }).click();
		await side.getByRole("button", { name: "General" }).waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Collapse sidebar" }).click();
		await side.waitFor({ state: "detached" });
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit", exact: true }).click();
		await page.getByRole("menuitem", { name: "New channel" }).click();
		const input = page.getByPlaceholder("Channel name");
		await input.waitFor();
		expect(await input.isVisible()).toBe(true);
		await side.getByRole("button", { name: "General" }).waitFor();
	}));

test("failed private channel leave keeps the room until retry succeeds", () =>
	withChat(async (page) => {
		let attempts = 0;
		const privateRoom = { ...room, private: true, members: ["alex", "ben"] };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [privateRoom, { id: "backup", name: "Backup", kind: "channel" }] } }));
		await page.route(`**/gotham/api/v1/channels/${room.id}`, (route) => {
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...privateRoom, ...route.request().postDataJSON() } });
		});
		await page.reload();
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Leave channel", { exact: true }).last().click();
		const alert = page.getByRole("alert");
		await alert.getByText("Could not leave General.").waitFor();
		expect(await side.getByRole("button", { name: "General" }).count()).toBe(1);
		await alert.getByRole("button", { name: "Try again" }).click();
		await side.getByRole("button", { name: "General" }).waitFor({ state: "detached" });
		expect(attempts).toBe(2);
	}));

test("a failed reaction rolls back and can be retried once", () =>
	withChat(async (page) => {
		let attempts = 0;
		await page.route(`**/gotham/api/chat/messages/${root.id}/reactions`, async (route) => {
			attempts++;
			const body = route.request().postDataJSON();
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...root, reactions: { [body.emoji]: ["alex"] } } });
		});
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [{ ...root, reactions: { "👍": ["ben"] } }] } }));
		await page.reload();
		const msg = page.locator(`#gx-msg-${root.id}`);
		await msg.getByRole("button", { name: "👍 1", exact: true }).click();
		const error = page.getByRole("alert");
		await error.getByText("Could not update reaction.").waitFor();
		await error.getByRole("button", { name: "Try again" }).click();
		await msg.getByRole("button", { name: "👍 1", exact: true }).waitFor();
		expect(attempts).toBe(2);
	}));

test("mute preference failure rolls back and retries", () =>
	withChat(async (page) => {
		let attempts = 0;
		await page.route("**/gotham/api/users/me/prefs", (route) => {
			const body = route.request().method() === "PUT" ? route.request().postDataJSON() : {};
			if (!body.muted) return route.fallback();
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: body });
		});
		const row = page.locator(".gx-ch-side").getByRole("button", { name: "General" });
		await row.click({ button: "right" });
		await page.getByText("Mute channel", { exact: true }).last().click();
		const alert = page.getByRole("alert");
		await alert.getByText("Could not update channel notifications.").waitFor();
		await row.click({ button: "right" });
		await page.getByText("Mute channel", { exact: true }).waitFor();
		expect(await page.getByText("Unmute channel", { exact: true }).count()).toBe(0);
		await page.locator(".bp6-context-menu-backdrop").click({ position: { x: 2, y: 2 } });
		await page.locator(".bp6-context-menu-backdrop").waitFor({ state: "detached" });
		await alert.getByRole("button", { name: "Try again" }).click();
		await alert.waitFor({ state: "detached" });
		await row.click({ button: "right" });
		await page.getByText("Unmute channel", { exact: true }).waitFor();
		expect(attempts).toBe(2);
	}));

test("channel draft retains attachments across room switches and reload", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room, second] } }));
		await page.reload();
		const side = page.locator(".gx-ch-side");
		const panel = page.getByRole("region", { name: "Messages" });
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		await draft.fill("My draft");
		await panel.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		await side.getByRole("button", { name: "Operations" }).click();
		expect(await panel.getByRole("button", { name: "Remove notes.txt" }).count()).toBe(0);
		await side.getByRole("button", { name: "General" }).click();
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		expect(await draft.inputValue()).toBe("My draft");
		await page.reload();
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		expect(await draft.inputValue()).toBe("My draft");
		const posted = page.waitForRequest((r) => r.url().endsWith("/v1/messages") && r.method() === "POST");
		await draft.press("Enter");
		expect((await posted).postDataJSON()).toMatchObject({ channel: room.id, text: "My draft", files: [attachment] });
	}));

test("inline message editing retries after a rejected save", () =>
	withChat(async (page) => {
		let attempts = 0;
		await page.route(`**/gotham/api/v1/messages/${root.id}`, async (route) => {
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...root, ...route.request().postDataJSON(), editedAt: new Date().toISOString() } });
		});
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Edit message", { exact: true }).last().click();
		const field = page.getByRole("textbox", { name: "Edit message" });
		await field.fill("Updated note");
		await field.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true })));
		expect(attempts).toBe(0);
		await field.press("Enter");
		await page.getByRole("alert").getByText("Could not save this message. Try again.").waitFor();
		expect(await field.inputValue()).toBe("Updated note");
		await page.getByRole("button", { name: "save", exact: true }).click();
		await page.getByText("Updated note", { exact: true }).waitFor();
		expect(attempts).toBe(2);
	}));

test("failed attachment uploads can be retried without reselecting the file", () =>
	withChat(async (page) => {
		let attempts = 0;
		await page.route("**/gotham/api/chat/files?*", (route) => {
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: attachment });
		});
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		const error = panel.getByRole("alert");
		await error.getByText("Could not upload notes.txt.").waitFor();
		await panel.getByRole("textbox", { name: "Message", exact: true }).fill("Intended attachment");
		expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(true);
		await error.getByRole("button", { name: "Try again" }).click();
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		expect(attempts).toBe(2);
		expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(false);
		await panel.locator('input[type="file"]').setInputFiles({ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) });
		await panel.getByRole("alert").getByText("Files must be non-empty and no larger than 8 MB: empty.txt.").waitFor();
		expect(attempts).toBe(2);
		expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(true);
		await panel.getByRole("button", { name: "Dismiss rejected files" }).click();
		expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(false);
	}));

test("keyboard retry of an attachment upload keeps focus inside the composer", () =>
	withChat(async (page) => {
		let attempts = 0;
		await page.route("**/gotham/api/chat/files?*", (route) => {
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: attachment });
		});
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		const retry = panel.getByRole("alert").getByRole("button", { name: "Try again" });
		await retry.waitFor();
		await retry.focus();
		await retry.press("Enter");
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		expect(attempts).toBe(2);
		expect(await panel.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== document.body)).toBe(true);
	}));

test("keyboard dismissal of attachment errors keeps focus in the composer", () =>
	withChat(async (page) => {
		await page.route("**/gotham/api/chat/files?*", (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
		const panel = page.getByRole("region", { name: "Messages" });
		const input = panel.locator('input[type="file"]');
		await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		const dismissUpload = panel.getByRole("button", { name: "Dismiss upload error" });
		await dismissUpload.waitFor();
		await dismissUpload.focus();
		await dismissUpload.press("Enter");
		await dismissUpload.waitFor({ state: "detached" });
		expect(await panel.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== document.body)).toBe(true);
		await input.setInputFiles({ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) });
		const dismissRejected = panel.getByRole("button", { name: "Dismiss rejected files" });
		await dismissRejected.waitFor();
		await dismissRejected.focus();
		await dismissRejected.press("Enter");
		await dismissRejected.waitFor({ state: "detached" });
		expect(await panel.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== document.body)).toBe(true);
	}));

test("send waits for a pending attachment upload", () =>
	withChat(async (page) => {
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => { release = resolve; });
		await page.route("**/gotham/api/chat/files?*", async (route) => {
			await held;
			return route.fulfill({ json: attachment });
		});
		const panel = page.getByRole("region", { name: "Messages" });
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		const send = panel.getByRole("button", { name: "Send", exact: true });
		const writes: unknown[] = [];
		page.on("request", (request) => {
			if (request.url().endsWith("/v1/messages") && request.method() === "POST") writes.push(request.postDataJSON());
		});
		await draft.fill("See attached");
		await panel.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		try {
			await panel.getByText("Uploading attachments…").waitFor({ timeout: 5000 });
			expect(await send.isDisabled()).toBe(true);
			await draft.press("Enter");
		} finally {
			release();
		}
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		expect(writes).toHaveLength(0);
		const posted = page.waitForRequest((request) => request.url().endsWith("/v1/messages") && request.method() === "POST");
		await send.click();
		expect((await posted).postDataJSON()).toMatchObject({ text: "See attached", files: [attachment] });
	}));

test("pending sends are not duplicated and keep the draft until acknowledged", () =>
	withChat(async (page) => {
		let attempts = 0;
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => { release = resolve; });
		await page.route("**/gotham/api/v1/messages", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			attempts++;
			const body = route.request().postDataJSON();
			await held;
			return route.fulfill({ json: { ...root, ...body, id: "new-note" } });
		});
		const panel = page.getByRole("region", { name: "Messages" });
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		await draft.fill("Pending note");
		const request = page.waitForRequest((r) => r.url().endsWith("/messages") && r.method() === "POST");
		await draft.press("Enter");
		await request;
		expect(await draft.inputValue()).toBe("Pending note");
		expect(await draft.getAttribute("readonly")).not.toBeNull();
		expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(true);
		await draft.press("Enter");
		expect(attempts).toBe(1);
		release();
		await page.waitForFunction(() => (document.querySelector('[aria-label="Message"]') as HTMLTextAreaElement)?.value === "");
	}));

for (const status of [200, 503]) {
	test(`a delayed inline edit ${status} does not replace a newer edit`, () =>
		withChat(async (page) => {
			const second = { ...root, id: "second", text: "Another note" };
			await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [root, second] } }));
			await page.reload();
			await page.getByText(second.text, { exact: true }).waitFor();
			let release = () => {};
			const pending = new Promise<void>((resolve) => { release = resolve; });
			await page.route(`**/gotham/api/v1/messages/${root.id}`, async (route) => {
				await pending;
				return route.fulfill({ status, json: status === 200 ? { ...root, ...route.request().postDataJSON() } : { error: "Unavailable" } });
			});
			await page.getByText(root.text, { exact: true }).click({ button: "right" });
			await page.getByText("Edit message", { exact: true }).last().click();
			const editor = page.getByRole("textbox", { name: "Edit message", exact: true });
			await editor.fill("Saved first note");
			const sent = page.waitForRequest((request) => request.url().endsWith(`/messages/${root.id}`) && request.method() === "PUT");
			await editor.press("Enter");
			await sent;
			await editor.press("Escape");
			await page.getByText(second.text, { exact: true }).click({ button: "right" });
			await page.getByText("Edit message", { exact: true }).last().click();
			await editor.fill("Keep this newer draft");
			const completed = page.waitForResponse((response) => response.url().endsWith(`/messages/${root.id}`) && response.status() === status);
			release();
			await completed;
			await page.waitForTimeout(100);
			expect(await editor.count()).toBe(1);
			expect(await editor.inputValue()).toBe("Keep this newer draft");
			expect(await page.getByRole("alert").count()).toBe(0);
			const nextWrite = page.waitForRequest((request) => request.url().endsWith(`/messages/${second.id}`) && request.method() === "PUT");
			await page.route(`**/gotham/api/v1/messages/${second.id}`, (route) => route.fulfill({ json: { ...second, ...route.request().postDataJSON() } }));
			await editor.press("Enter");
			expect((await nextWrite).postDataJSON().text).toBe("Keep this newer draft");
			await page.getByText("Keep this newer draft", { exact: true }).waitFor();
		}));
}

test("creating a channel in multi-view opens it alongside the current rooms", () =>
	withChat(async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) => route.request().method() === "POST"
			? route.fulfill({ json: { ...route.request().postDataJSON(), id: "planning" } }) : route.fallback());
		await page.getByRole("main").getByRole("button", { name: "View", exact: true }).click();
		await page.getByText("Multi-view", { exact: true }).click();
		await page.getByRole("button", { name: "Channels", exact: true }).click();
		await page.getByRole("button", { name: "Create channel" }).click();
		const field = page.getByPlaceholder("Channel name");
		await field.fill("Planning");
		await field.press("Enter");
		await page.getByRole("region", { name: "Planning", exact: true }).waitFor({ timeout: 5000 });
		expect(await page.getByRole("region", { name: "General", exact: true }).isVisible()).toBe(true);
		expect(await page.getByRole("button", { name: "Planning", exact: true }).getAttribute("aria-pressed")).toBe("true");
		expect(await page.getByText("Displaying 2 channels").isVisible()).toBe(true);
	}));

test("channel creation retries cleanly after a rejected POST without duplicating on blur", () =>
	withChat(async (page) => {
		let writes = 0;
		await page.route("**/gotham/api/v1/channels", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			writes++;
			return route.fulfill(writes === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ...route.request().postDataJSON(), id: "planning" } });
		});
		await page.getByRole("button", { name: "New channel" }).last().click();
		const field = page.getByPlaceholder("Channel name");
		await field.fill("Planning");
		await field.press("Enter");
		await page.getByRole("alert").getByText("Could not create channel. Try again.").waitFor();
		expect(await field.inputValue()).toBe("Planning");
		await field.press("Enter");
		await page.getByRole("button", { name: "Planning" }).waitFor();
		expect(writes).toBe(2);
	}));

test("an upload that finishes after switching rooms lands in the draft it started from", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room, second] } }));
		await page.reload();
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => { release = resolve; });
		let started: () => void = () => {};
		const begun = new Promise<void>((resolve) => { started = resolve; });
		await page.route("**/gotham/api/chat/files?*", async (route) => {
			started();
			await held;
			return route.fulfill({ json: attachment });
		});
		const side = page.locator(".gx-ch-side");
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		await begun;
		await side.getByRole("button", { name: "Operations" }).click();
		await panel.getByRole("textbox", { name: "Message", exact: true }).waitFor();
		release();
		await page.waitForFunction(() => Boolean(localStorage.getItem("gotham.chat.draft-meta.general")));
		expect(await panel.getByRole("button", { name: "Remove notes.txt" }).count()).toBe(0);
		await side.getByRole("button", { name: "General" }).click();
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		await side.getByRole("button", { name: "Operations" }).click();
		expect(await panel.getByRole("button", { name: "Remove notes.txt" }).count()).toBe(0);
	}));

test("failed uploads after switching rooms remain retryable in the original draft", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room, second] } }));
		await page.reload();
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => { release = resolve; });
		let started: () => void = () => {};
		const begun = new Promise<void>((resolve) => { started = resolve; });
		let attempts = 0;
		await page.route("**/gotham/api/chat/files?*", async (route) => {
			attempts++;
			if (attempts === 1) {
				started();
				await held;
				return route.fulfill({ status: 503, json: { error: "Unavailable" } });
			}
			return route.fulfill({ json: attachment });
		});
		const side = page.locator(".gx-ch-side");
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.getByRole("textbox", { name: "Message", exact: true }).fill("Keep this with the file");
		await panel.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		await begun;
		await side.getByRole("button", { name: "Operations" }).click();
		await panel.getByRole("textbox", { name: "Message", exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelector('.gx-ch-composer textarea')?.getAttribute('placeholder')?.includes('Operations'), undefined, { timeout: 8000 });
		const failed = page.waitForResponse((response) => response.url().includes("/gotham/api/chat/files?") && response.status() === 503);
		release();
		await failed;
		await page.waitForTimeout(200);
		await side.getByRole("button", { name: "General" }).click();
		const error = panel.getByRole("alert");
		await error.getByText("Could not upload notes.txt.").waitFor({ timeout: 8000 }).catch(async () => {
			throw new Error(JSON.stringify(await page.evaluate(() => ({ deferred: localStorage.getItem('gotham.chat.draft-meta.general'), body: document.body.innerText.slice(-800), room: document.querySelector('.gx-ch-composer textarea')?.getAttribute('placeholder') }))));
		});
		expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(true);
		expect(await panel.getByRole("textbox", { name: "Message", exact: true }).inputValue()).toBe("Keep this with the file");
		await error.getByRole("button", { name: "Try again" }).click();
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		expect(attempts).toBe(2);
	}));

test("two same-name uploads remain independently removable", () =>
	withChat(async (page) => {
		let uploads = 0;
		await page.route("**/gotham/api/chat/files?*", (route) => {
			uploads++;
			return route.fulfill({ json: { ...attachment, id: `file-${uploads}` } });
		});
		const panel = page.getByRole("region", { name: "Messages" });
		const input = panel.locator('input[type="file"]');
		await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		await page.waitForFunction(() => document.querySelectorAll('[aria-label="Remove notes.txt"]').length === 2);
		const removes = panel.getByRole("button", { name: "Remove notes.txt" });
		await removes.last().click();
		expect(await removes.count()).toBe(1);
		const sent = page.waitForRequest((request) => request.url().endsWith("/v1/messages") && request.method() === "POST");
		await panel.getByRole("button", { name: "Send", exact: true }).click();
		expect((await sent).postDataJSON().files).toEqual([{ ...attachment, id: "file-1" }]);
	}));

test("concurrent uploads settling in reverse order both remain in the draft", () =>
	withChat(async (page) => {
		let releaseFirst: () => void = () => {};
		const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
		let started: () => void = () => {};
		const begun = new Promise<void>((resolve) => { started = resolve; });
		await page.route("**/gotham/api/chat/files?*", async (route) => {
			const name = new URL(route.request().url()).searchParams.get("name");
			if (name === "first.txt") {
				started();
				await first;
			}
			return route.fulfill({ json: { ...attachment, id: name, name } });
		});
		const panel = page.getByRole("region", { name: "Messages" });
		const input = panel.locator('input[type="file"]');
		await input.setInputFiles({ name: "first.txt", mimeType: "text/plain", buffer: Buffer.from("first") });
		await begun;
		try {
			await input.setInputFiles({ name: "second.txt", mimeType: "text/plain", buffer: Buffer.from("second") });
			await panel.getByRole("button", { name: "Remove second.txt" }).waitFor();
			expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(true);
		} finally {
			releaseFirst();
		}
		await panel.getByRole("button", { name: "Remove first.txt" }).waitFor();
		expect(await panel.getByRole("button", { name: "Remove second.txt" }).count()).toBe(1);
		expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(false);
	}));

test("an upload stays pending when returning to its room before the request settles", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room, second] } }));
		await page.reload();
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => { release = resolve; });
		let started: () => void = () => {};
		const begun = new Promise<void>((resolve) => { started = resolve; });
		await page.route("**/gotham/api/chat/files?*", async (route) => {
			started();
			await held;
			return route.fulfill({ json: attachment });
		});
		const side = page.locator(".gx-ch-side");
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.getByRole("textbox", { name: "Message", exact: true }).fill("Keep attachment pending");
		await panel.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") });
		await begun;
		try {
			await side.getByRole("button", { name: "Operations" }).click();
			await page.waitForFunction(() => document.querySelector('.gx-ch-composer textarea')?.getAttribute('placeholder')?.includes('Operations'));
			await side.getByRole("button", { name: "General" }).click();
			await panel.getByText("Uploading attachments…").waitFor();
			expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(true);
			const draft = panel.getByRole("textbox", { name: "Message", exact: true });
			await draft.press("Enter");
			expect(await panel.getByRole("button", { name: "Remove notes.txt" }).count()).toBe(0);
		} finally {
			release();
		}
		await panel.getByRole("button", { name: "Remove notes.txt" }).waitFor();
		expect(await panel.getByRole("button", { name: "Send", exact: true }).isDisabled()).toBe(false);
	}));

test("switching rooms clears a quote target from the previous room", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room, second] } }));
		const writes: unknown[] = [];
		await page.route("**/gotham/api/v1/messages", (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			writes.push(route.request().postDataJSON());
			return route.fulfill({ json: { ...root, ...route.request().postDataJSON(), id: "new-note" } });
		});
		await page.reload();
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Quote reply", { exact: true }).last().click();
		const side = page.locator(".gx-ch-side");
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.getByRole("button", { name: "Cancel reply" }).waitFor();
		await side.getByRole("button", { name: "Operations" }).click();
		await page.waitForFunction(() => document.querySelector('.gx-ch-composer textarea')?.getAttribute('placeholder')?.includes('Operations'));
		expect(await panel.getByRole("button", { name: "Cancel reply" }).count()).toBe(0);
		await panel.getByRole("textbox", { name: "Message", exact: true }).fill("New room note");
		await panel.getByRole("button", { name: "Send", exact: true }).click();
		await page.waitForFunction(() => document.querySelector('.gx-ch-composer textarea')?.value === '');
		expect(writes).toHaveLength(1);
		expect(writes[0]).toMatchObject({ channel: second.id, text: "New room note" });
		expect(writes[0]).not.toHaveProperty("replyTo");
	}));

test("deleting the quoted message clears the reply banner so the next send is not rejected", () =>
	withChat(async (page) => {
		const writes: unknown[] = [];
		await page.route("**/gotham/api/v1/messages/*", (route) => (route.request().method() === "DELETE" ? route.fulfill({ status: 204 }) : route.fallback()));
		await page.route("**/gotham/api/v1/messages", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			writes.push(route.request().postDataJSON());
			return route.fulfill({ json: { ...root, ...route.request().postDataJSON(), id: "reply" } });
		});
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Quote reply", { exact: true }).last().click();
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.getByRole("button", { name: "Cancel reply" }).waitFor();
		await page.getByText(root.text, { exact: true }).first().click({ button: "right" });
		await page.getByText("Delete message", { exact: true }).last().click();
		await page.getByRole("button", { name: "Delete", exact: true }).click();
		await panel.getByRole("button", { name: "Cancel reply" }).waitFor({ state: "detached" });
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		await draft.fill("Fresh message");
		await draft.press("Enter");
		await page.getByText("Fresh message", { exact: true }).waitFor();
		expect(writes).toHaveLength(1);
		expect(writes[0]).not.toHaveProperty("replyTo");
	}));

test("removing yourself from a private room in Manage members drops the room from the sidebar", () =>
	withChat(async (page) => {
		const ben = { id: "ben", username: "ben", displayName: "Ben Smith", initials: "BS", email: "ben@example.test" };
		const privateRoom = { ...room, private: true, members: ["alex", "ben"], createdBy: "ben" };
		const writes: unknown[] = [];
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [ben] } }));
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: { ben, alex: { id: "alex", username: "alex", displayName: "Alex", initials: "AX", email: "alex@example.test" } } } }));
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [privateRoom, { id: "backup", name: "Backup", kind: "channel" }] } }));
		await page.route(`**/gotham/api/v1/channels/${room.id}`, (route) => {
			writes.push(route.request().postDataJSON());
			return route.fulfill({ json: { ...privateRoom, ...route.request().postDataJSON() } });
		});
		await page.reload();
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Manage members", { exact: true }).last().click();
		const dialog = page.getByRole("dialog", { name: "Manage members" });
		await dialog.getByText("Alex", { exact: true }).waitFor();
		await dialog.getByRole("button", { name: "Remove" }).first().click();
		await dialog.getByRole("button", { name: "Save members" }).click();
		await side.getByRole("button", { name: "General" }).waitFor({ state: "detached" });
		expect(writes).toHaveLength(1);
		expect((writes[0] as { members: string[] }).members).not.toContain("alex");
	}));

test("Mark unread keeps the New divider after leaving and returning to the room", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		const other = { id: "later", channel: room.id, text: "Follow up", author: "ben", createdAt: "2025-06-01T11:00:00Z" };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room, second] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [root, other] } }));
		await page.reload();
		await page.getByText(other.text, { exact: true }).waitFor();
		expect(await page.locator(".gx-ch-new-line").count()).toBe(0);
		await page.getByText(other.text, { exact: true }).click({ button: "right" });
		await page.getByText("Mark unread", { exact: true }).last().click();
		await page.locator(".gx-ch-new-line").waitFor();
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "Operations" }).click();
		await side.getByRole("button", { name: "General" }).click();
		await page.getByText(other.text, { exact: true }).waitFor();
		await page.locator(".gx-ch-new-line").waitFor();
		expect(await page.locator(".gx-ch-new-line").count()).toBe(1);
	}));

test("Escape clears the sidebar channel search and restores the full list", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room, second] } }));
		await page.reload();
		const side = page.locator(".gx-ch-side");
		const search = side.getByRole("textbox", { name: "Search channels" });
		await search.fill("Oper");
		await side.getByRole("button", { name: "General" }).waitFor({ state: "detached" });
		await search.press("Escape");
		expect(await search.inputValue()).toBe("");
		await side.getByRole("button", { name: "General" }).waitFor();
		await side.getByRole("button", { name: "Operations" }).waitFor();
	}));

test("the shell new command opens channel creation even with the sidebar collapsed", () =>
	withChat(async (page) => {
		await page.getByRole("button", { name: "Collapse sidebar" }).click();
		await page.getByRole("textbox", { name: "Search channels" }).waitFor({ state: "detached" });
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		const field = page.getByPlaceholder("Channel name");
		await field.waitFor();
		expect(await field.evaluate((el) => el === document.activeElement)).toBe(true);
	}));

test("Escape then an immediate Enter on a closing channel menu does not archive the room", () =>
	withChat(async (page) => {
		let writes = 0;
		await page.route(`**/gotham/api/v1/channels/${room.id}`, (route) => {
			writes++;
			return route.fulfill({ json: { ...room, ...route.request().postDataJSON() } });
		});
		for (let i = 0; i < 10; i++) {
			const trigger = page.getByRole("button", { name: "Channel actions" });
			await trigger.focus();
			await trigger.press("Enter");
			const item = page.getByRole("menuitem", { name: "Archive channel" });
			await item.waitFor();
			await item.focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press("Enter");
			await page.locator(".bp6-popover-transition-container").waitFor({ state: "detached" }).catch(() => undefined);
			await page.waitForTimeout(150);
		}
		expect(writes).toBe(0);
	}));

test("Escape then an immediate Enter on a closing message actions menu does not open delete", () =>
	withChat(async (page) => {
		for (let i = 0; i < 10; i++) {
			await page.getByText(root.text, { exact: true }).hover();
			const trigger = page.getByRole("button", { name: "More actions" }).first();
			await trigger.focus();
			await trigger.press("Enter");
			const item = page.getByRole("menuitem", { name: "Delete message" });
			await item.waitFor();
			await item.focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press("Enter");
			await item.waitFor({ state: "hidden", timeout: 2000 }).catch(() => undefined);
			await page.waitForTimeout(150);
		}
		expect(await page.getByRole("button", { name: "Delete", exact: true }).count()).toBe(0);
	}));

const escapeTabLeaks = async (page: Page, open: () => Promise<void>, itemName: string) => {
	let leaked = 0;
	for (let i = 0; i < 25; i++) {
		await open();
		await page.getByRole("menuitem", { name: itemName }).waitFor();
		await page.waitForTimeout(250);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		await page.waitForTimeout(60);
		const inside = await page.evaluate(() => {
			const active = document.activeElement;
			return !!active && (!!active.closest(".bp6-portal") || active.classList.contains("bp6-overlay-start-focus-trap") || active.classList.contains("bp6-overlay-end-focus-trap"));
		});
		if (inside) leaked++;
		await page.waitForTimeout(350);
	}
	return leaked;
};

test("Escape then an immediate Tab on the channel actions popover leaves focus outside the overlay", () =>
	withChat(async (page) => {
		const leaked = await escapeTabLeaks(
			page,
			async () => {
				const trigger = page.getByRole("button", { name: "Channel actions" });
				await trigger.focus();
				await trigger.press("Enter");
			},
			"Archive channel",
		);
		expect(leaked).toBe(0);
	}));

test("Escape then an immediate Tab on the message actions popover leaves focus outside the overlay", () =>
	withChat(async (page) => {
		const leaked = await escapeTabLeaks(
			page,
			async () => {
				await page.getByText(root.text, { exact: true }).hover();
				const trigger = page.getByRole("button", { name: "More actions" }).first();
				await trigger.focus();
				await trigger.press("Enter");
			},
			"Delete message",
		);
		expect(leaked).toBe(0);
	}));

test("Escape then an immediate Tab on the Edit menu leaves focus outside the overlay", () =>
	withChat(async (page) => {
		const leaked = await escapeTabLeaks(
			page,
			async () => {
				const trigger = page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit", exact: true });
				await trigger.focus();
				await trigger.press("Enter");
			},
			"New channel",
		);
		expect(leaked).toBe(0);
	}));

test("Escape then an immediate Tab on the View and Window menus leaves focus outside the overlay", () =>
	withChat(async (page) => {
		const view = await escapeTabLeaks(
			page,
			async () => {
				const trigger = page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true });
				await trigger.focus();
				await trigger.press("Enter");
			},
			"Multi-view",
		);
		expect(view).toBe(0);
		const window = await escapeTabLeaks(
			page,
			async () => {
				const trigger = page.locator(".gx-ch-menubar").getByRole("button", { name: "Window", exact: true });
				await trigger.focus();
				await trigger.press("Enter");
			},
			"Copy link",
		);
		expect(window).toBe(0);
	}));

test("Escape then an immediate Tab on the pinned messages popover leaves focus outside the overlay", () =>
	withChat(async (page) => {
		let leaked = 0;
		for (let i = 0; i < 25; i++) {
			const trigger = page.getByRole("button", { name: "Pinned messages" });
			await trigger.focus();
			await trigger.press("Enter");
			await page.getByText("Pinned messages", { exact: true }).waitFor();
			await page.waitForTimeout(250);
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.waitForTimeout(60);
			const inside = await page.evaluate(() => {
				const active = document.activeElement;
				return !!active && (!!active.closest(".bp6-portal") || active.classList.contains("bp6-overlay-start-focus-trap") || active.classList.contains("bp6-overlay-end-focus-trap"));
			});
			if (inside) leaked++;
			await page.waitForTimeout(350);
		}
		expect(leaked).toBe(0);
	}));

const composingEscape = (locator: ReturnType<Page["locator"]>) =>
	locator.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, isComposing: true, bubbles: true, cancelable: true })));

test("Escape during IME composition does not discard chat text or close the field", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		await page.route("**/gotham/api/v1/channels", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { data: [room, second] } }) : route.fallback()));
		await page.reload();
		const side = page.locator(".gx-ch-side");
		const sideSearch = side.getByRole("textbox", { name: "Search channels" });
		await sideSearch.fill("Oper");
		await composingEscape(sideSearch);
		expect(await sideSearch.inputValue()).toBe("Oper");
		await sideSearch.fill("");

		await page.getByRole("button", { name: "Search messages" }).click();
		const search = page.getByRole("textbox", { name: "Search messages" });
		await search.fill("Review");
		await composingEscape(search);
		expect(await search.isVisible()).toBe(true);
		expect(await search.inputValue()).toBe("Review");
		await search.press("Escape");

		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Quote reply", { exact: true }).last().click();
		const panel = page.getByRole("region", { name: "Messages" });
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		await composingEscape(draft);
		expect(await panel.getByRole("button", { name: "Cancel reply" }).count()).toBe(1);

		await page.getByText(root.text, { exact: true }).first().click({ button: "right" });
		await page.getByText("Edit message", { exact: true }).last().click();
		const edit = page.getByRole("textbox", { name: "Edit message" });
		await edit.fill("Changed");
		await composingEscape(edit);
		expect(await edit.isVisible()).toBe(true);
		expect(await edit.inputValue()).toBe("Changed");
		await edit.press("Escape");

		await page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit", exact: true }).click();
		await page.getByRole("menuitem", { name: "New channel" }).click();
		const name = page.getByPlaceholder("Channel name");
		await name.fill("Plan");
		await composingEscape(name);
		expect(await name.isVisible()).toBe(true);
		expect(await name.inputValue()).toBe("Plan");
	}));

test("keyboard archive keeps the room open and returns focus to Channel actions", () =>
	withChat(async (page) => {
		await page.route(`**/gotham/api/v1/channels/${room.id}`, (route) => route.fulfill({ json: { ...room, ...route.request().postDataJSON() } }));
		const trigger = page.getByRole("button", { name: "Channel actions" });
		await trigger.focus();
		await trigger.press("Enter");
		const entry = page.getByRole("menuitem", { name: "Archive channel" });
		await entry.waitFor();
		await entry.focus();
		await entry.press("Enter");
		await page.getByText("This channel is archived.", { exact: false }).waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Channel actions");
		expect(await trigger.isVisible()).toBe(true);
	}));

test("keyboard menu actions return focus to the menu trigger", () =>
	withChat(async (page) => {
		await page.route(`**/gotham/api/v1/channels/${room.id}`, (route) => route.fulfill({ json: { ...room, ...route.request().postDataJSON() } }));
		await page.route("**/gotham/api/chat/messages/*/pin", (route) => route.fulfill({ json: { ...root, pinned: false } }));
		const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? "");
		for (const item of ["Mute channel", "Add to favorites", "Copy link", "Archive channel"]) {
			const trigger = page.getByRole("button", { name: "Channel actions" });
			await trigger.focus();
			await trigger.press("Enter");
			const entry = page.getByRole("menuitem", { name: item });
			await entry.waitFor();
			await entry.focus();
			await page.keyboard.press("Enter");
			await page.waitForTimeout(400);
			expect(await focused()).toBe("Channel actions");
			await page.waitForTimeout(250);
		}
		for (const item of ["Copy text", "Mark unread", "Unpin message", "Quote reply"]) {
			await page.getByText(root.text, { exact: true }).first().hover();
			const trigger = page.getByRole("button", { name: "More actions" }).first();
			await trigger.focus();
			await trigger.press("Enter");
			const entry = page.getByRole("menuitem", { name: item });
			await entry.waitFor();
			await entry.focus();
			await page.keyboard.press("Enter");
			await page.waitForTimeout(400);
			expect(await focused()).toBe("More actions");
			await page.waitForTimeout(250);
		}
	}));

test("Reply in thread from the message menu focuses the thread reply composer", () =>
	withChat(async (page) => {
		await page.getByText(root.text, { exact: true }).first().hover();
		const trigger = page.getByRole("button", { name: "More actions" }).first();
		await trigger.focus();
		await trigger.press("Enter");
		const mi = page.getByRole("menuitem", { name: "Reply in thread" });
		await mi.waitFor();
		await mi.focus();
		await page.keyboard.press("Enter");
		const reply = page.getByPlaceholder("Reply in thread...");
		await reply.waitFor();
		expect(await reply.evaluate((el) => el === document.activeElement)).toBe(true);
	}));

test("a repeated Enter on Add to favorites does not double-toggle the channel", () =>
	withChat(async (page) => {
		const writes: unknown[] = [];
		await page.route("**/gotham/api/users/me/prefs", async (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {}, channelFavorites: [] } });
			writes.push(route.request().postDataJSON());
			return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {}, channelFavorites: [] } });
		});
		const trigger = page.getByRole("button", { name: "Channel actions" });
		await trigger.focus();
		await trigger.press("Enter");
		const entry = page.getByRole("menuitem", { name: "Add to favorites" });
		await entry.waitFor();
		await entry.focus();
		await Promise.all([page.keyboard.press("Enter"), page.keyboard.press("Enter")]);
		await page.waitForTimeout(500);
		expect(writes).toHaveLength(1);
		expect(writes[0]).toMatchObject({ channelFavorites: [room.id] });
	}));

test("Reply in thread from the message menu focuses the thread reply composer", () =>
	withChat(async (page) => {
		await page.getByText(root.text, { exact: true }).first().hover();
		const trigger = page.getByRole("button", { name: "More actions" }).first();
		await trigger.focus();
		await trigger.press("Enter");
		const mi = page.getByRole("menuitem", { name: "Reply in thread" });
		await mi.waitFor();
		await mi.focus();
		await page.keyboard.press("Enter");
		const reply = page.getByPlaceholder("Reply in thread...");
		await reply.waitFor();
		expect(await reply.evaluate((el) => el === document.activeElement)).toBe(true);
	}));

test("a double-click on Save members sends one membership update", () =>
	withChat(async (page) => {
		const ben = { id: "ben", username: "ben", displayName: "Ben Smith", initials: "BS", email: "ben@example.test" };
		const multi = { ...room, members: ["alex", "ben"] };
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [ben] } }));
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: { ben, alex: { id: "alex", username: "alex", displayName: "Alex", initials: "AX", email: "alex@example.test" } } } }));
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [multi] } }));
		const puts: unknown[] = [];
		await page.route(`**/gotham/api/v1/channels/${room.id}`, async (route) => {
			puts.push(route.request().postDataJSON());
			await new Promise((r) => setTimeout(r, 300));
			return route.fulfill({ json: { ...multi, ...route.request().postDataJSON() } });
		});
		await page.reload();
		await page.locator(".gx-ch-room").getByRole("button", { name: "Members", exact: true }).click();
		await page.getByRole("button", { name: "Manage members" }).first().click();
		const save = page.getByRole("dialog", { name: "Manage members" }).getByRole("button", { name: "Save members" });
		await save.waitFor();
		await save.evaluate((el) => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
		await page.waitForTimeout(900);
		expect(puts).toHaveLength(1);
	}));

test("a repeated Enter on Add to favorites does not double-toggle the channel", () =>
	withChat(async (page) => {
		const writes: unknown[] = [];
		await page.route("**/gotham/api/users/me/prefs", async (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {}, channelFavorites: [] } });
			writes.push(route.request().postDataJSON());
			return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {}, channelFavorites: [] } });
		});
		const trigger = page.getByRole("button", { name: "Channel actions" });
		await trigger.focus();
		await trigger.press("Enter");
		const entry = page.getByRole("menuitem", { name: "Add to favorites" });
		await entry.waitFor();
		await entry.focus();
		await Promise.all([page.keyboard.press("Enter"), page.keyboard.press("Enter")]);
		await page.waitForTimeout(500);
		expect(writes).toHaveLength(1);
		expect(writes[0]).toMatchObject({ channelFavorites: [room.id] });
	}));

test("Reply in thread from the message menu focuses the thread reply composer", () =>
	withChat(async (page) => {
		await page.getByText(root.text, { exact: true }).first().hover();
		const trigger = page.getByRole("button", { name: "More actions" }).first();
		await trigger.focus();
		await trigger.press("Enter");
		const mi = page.getByRole("menuitem", { name: "Reply in thread" });
		await mi.waitFor();
		await mi.focus();
		await page.keyboard.press("Enter");
		const reply = page.getByPlaceholder("Reply in thread...");
		await reply.waitFor();
		expect(await reply.evaluate((el) => el === document.activeElement)).toBe(true);
	}));

test("a double-click on the channel dialog Save sends one update", () =>
	withChat(async (page) => {
		const puts: unknown[] = [];
		await page.route(`**/gotham/api/v1/channels/${room.id}`, async (route) => {
			puts.push(route.request().postDataJSON());
			await new Promise((r) => setTimeout(r, 300));
			return route.fulfill({ json: { ...room, ...route.request().postDataJSON() } });
		});
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Rename channel" }).click();
		await page.getByRole("textbox", { name: "Channel name" }).fill("Renamed");
		const save = page.getByRole("dialog").getByRole("button", { name: "Save", exact: true });
		await save.evaluate((el) => {
			(el as HTMLButtonElement).click();
			(el as HTMLButtonElement).click();
		});
		await page.waitForTimeout(900);
		expect(puts).toHaveLength(1);
	}));

test("a topic can be saved after cancelling a rename that is still pending", () =>
	withChat(async (page) => {
		const puts: Record<string, unknown>[] = [];
		await page.route(`**/gotham/api/v1/channels/${room.id}`, async (route) => {
			puts.push(route.request().postDataJSON());
			await new Promise((r) => setTimeout(r, 600));
			return route.fulfill({ json: { ...room, ...route.request().postDataJSON() } });
		});
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Rename channel" }).click();
		await page.getByRole("textbox", { name: "Channel name" }).fill("Renamed");
		await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
		await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Edit topic" }).click();
		await page.getByRole("textbox", { name: "Topic" }).fill("New topic");
		await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
		await page.waitForTimeout(1500);
		expect(puts.some((body) => body.topic === "New topic")).toBe(true);
	}));

test("a double-click on a delete confirmation sends one delete", () =>
	withChat(async (page) => {
		let messageDeletes = 0;
		await page.route("**/gotham/api/v1/messages/*", async (route) => {
			if (route.request().method() !== "DELETE") return route.fallback();
			messageDeletes++;
			await new Promise((r) => setTimeout(r, 300));
			return route.fulfill({ status: 204 });
		});
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Delete message", { exact: true }).last().click();
		const confirm = page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true });
		await confirm.waitFor();
		await confirm.evaluate((el) => {
			(el as HTMLButtonElement).click();
			(el as HTMLButtonElement).click();
		});
		await page.waitForTimeout(900);
		expect(messageDeletes).toBe(1);
		expect(await page.getByText(root.text, { exact: true }).count()).toBe(0);
	}));

test("a double-click on the channel delete confirmation sends one delete", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		const owned = { ...room, createdBy: "alex" };
		await page.route("**/gotham/api/v1/channels", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { data: [owned, second] } }) : route.fallback()));
		await page.reload();
		let channelDeletes = 0;
		await page.route(`**/gotham/api/v1/channels/${room.id}`, async (route) => {
			if (route.request().method() !== "DELETE") return route.fallback();
			channelDeletes++;
			await new Promise((r) => setTimeout(r, 300));
			return route.fulfill({ status: 204 });
		});
		await page.locator(".gx-ch-side").getByRole("button", { name: "General" }).click({ button: "right" });
		await page.getByText("Delete channel", { exact: true }).last().click();
		const confirm = page.getByRole("alertdialog").getByRole("button", { name: "Delete channel", exact: true });
		await confirm.waitFor();
		await confirm.evaluate((el) => {
			(el as HTMLButtonElement).click();
			(el as HTMLButtonElement).click();
		});
		await page.waitForTimeout(900);
		expect(channelDeletes).toBe(1);
	}));

test("a chat link navigation switches the shown room", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		const later = { id: "later", channel: second.id, text: "Operations note", author: "ben", createdAt: "2025-06-01T11:00:00Z" };
		await page.route("**/gotham/api/v1/channels", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { data: [room, second] } }) : route.fallback()));
		await page.route("**/gotham/api/v1/messages", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { data: [root, later] } }) : route.fallback()));
		await page.reload();
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "Operations" }).click();
		await page.getByText(later.text, { exact: true }).waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/gothamChatApp?channel=general&message=note");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText(root.text, { exact: true }).waitFor();
		expect(await page.locator(".gx-ch-title").first().textContent()).toContain("General");
		expect(await side.getByRole("button", { name: "General" }).getAttribute("aria-current")).toBe("page");
		await page.waitForTimeout(400);
		expect(await page.locator("#gx-msg-note.gx-highlight").count()).toBe(1);
	}));

test("an input method commit keydown reporting keyCode 229 does not send or discard", () =>
	withChat(async (page) => {
		const posts: unknown[] = [];
		await page.route("**/gotham/api/v1/messages", (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			posts.push(route.request().postDataJSON());
			return route.fulfill({ json: { ...root, ...route.request().postDataJSON(), id: "sent" } });
		});
		const panel = page.getByRole("region", { name: "Messages" });
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		await draft.fill("Half typed");
		await draft.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, isComposing: false, bubbles: true, cancelable: true })));
		await page.waitForTimeout(400);
		expect(posts).toHaveLength(0);
		expect(await draft.inputValue()).toBe("Half typed");
		await draft.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, isComposing: false, bubbles: true, cancelable: true })));
		await page.waitForTimeout(200);
		await page.getByRole("button", { name: "Search messages" }).click();
		const search = page.getByRole("textbox", { name: "Search messages" });
		await search.fill("Review");
		await search.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, isComposing: false, bubbles: true, cancelable: true })));
		await page.waitForTimeout(200);
		expect(await search.isVisible()).toBe(true);
		expect(await search.inputValue()).toBe("Review");
		const sideSearch = page.locator(".gx-ch-side").getByRole("textbox", { name: "Search channels" });
		await sideSearch.fill("Oper");
		await sideSearch.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, isComposing: false, bubbles: true, cancelable: true })));
		await page.waitForTimeout(200);
		expect(await sideSearch.inputValue()).toBe("Oper");
	}));

test("a file dropped outside the room does not leave Chat or attach anywhere", () =>
	withChat(async (page) => {
		let uploads = 0;
		await page.route("**/gotham/api/chat/files?*", (route) => {
			uploads++;
			return route.fulfill({ json: attachment });
		});
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.getByRole("textbox", { name: "Message", exact: true }).fill("Keep me");
		await panel.evaluate((element) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(new File(["x"], "stray.txt", { type: "text/plain" }));
			element.dispatchEvent(new DragEvent("dragover", { dataTransfer, bubbles: true, cancelable: true }));
		});
		const overlay = panel.getByText("Drop files to attach", { exact: true });
		await overlay.waitFor();
		const result = await page.evaluate(() => {
			const target = document.querySelector(".gx-ch-side") as HTMLElement;
			const data = new DataTransfer();
			data.items.add(new File(["x"], "stray.txt", { type: "text/plain" }));
			const over = new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true });
			target.dispatchEvent(over);
			const drop = new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
			target.dispatchEvent(drop);
			return { over: over.defaultPrevented, drop: drop.defaultPrevented };
		});
		expect(result).toEqual({ over: true, drop: true });
		expect(await overlay.count()).toBe(0);
		await page.waitForTimeout(300);
		expect(uploads).toBe(0);
		expect(await panel.getByRole("button", { name: "Remove stray.txt" }).count()).toBe(0);
		expect(await panel.getByRole("textbox", { name: "Message", exact: true }).inputValue()).toBe("Keep me");
	}));

test("escape then tab out of an emoji picker does not lose focus to the page", () =>
	withChat(async (page) => {
		const panel = page.getByRole("region", { name: "Messages" });
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		await draft.fill("Hello");
		for (const name of ["Insert emoji", "Add reaction"]) {
			if (name === "Add reaction") await page.getByText(root.text, { exact: true }).first().hover();
			const trigger = name === "Insert emoji" ? panel.getByRole("button", { name }) : page.getByRole("button", { name }).first();
			const picker = page.locator(".gx-emoji").filter({ visible: true });
			await trigger.click();
			await picker.waitFor();
			await page.keyboard.press("Escape");
			await picker.waitFor({ state: "detached" });
			expect(await trigger.evaluate((el) => el === document.activeElement)).toBe(true);
			await trigger.click();
			await picker.waitFor();
			await page.waitForTimeout(500);
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.waitForTimeout(150);
			expect(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest(".gx-emoji, .bp6-popover")))).toBe(false);
			await picker.waitFor({ state: "detached" });
		}
		expect(await draft.inputValue()).toBe("Hello");
	}));

test("deleting a message moves focus to the composer instead of the page body", () =>
	withChat(async (page) => {
		await page.route(`**/gotham/api/v1/messages/${root.id}`, (route) => (route.request().method() === "DELETE" ? route.fulfill({ status: 204 }) : route.fallback()));
		const trigger = page.getByRole("button", { name: "More actions" }).first();
		await trigger.focus();
		await trigger.press("Enter");
		await page.getByRole("menuitem", { name: "Delete message" }).click();
		await page.getByRole("button", { name: "Delete" }).click();
		await page.getByRole("alertdialog").waitFor({ state: "detached" });
		const draft = page.getByRole("region", { name: "Messages" }).getByRole("textbox", { name: "Message", exact: true });
		expect(await draft.evaluate((el) => el === document.activeElement)).toBe(true);
	}));

test("deleting a channel moves focus to the sidebar instead of the page body", () =>
	withChat(async (page) => {
		const second = { id: "operations", name: "Operations", kind: "channel" };
		const owned = { ...room, createdBy: "alex" };
		await page.route("**/gotham/api/v1/channels", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { data: [owned, second] } }) : route.fallback()));
		await page.reload();
		await page.route(`**/gotham/api/v1/channels/${room.id}`, (route) => (route.request().method() === "DELETE" ? route.fulfill({ status: 204 }) : route.fallback()));
		const trigger = page.getByRole("button", { name: "Channel actions" });
		await trigger.focus();
		await trigger.press("Enter");
		await page.getByRole("menuitem", { name: "Delete channel" }).click();
		await page.getByRole("button", { name: "Delete channel" }).last().click();
		const side = page.locator(".gx-ch-side");
		await side.getByRole("button", { name: "Operations" }).waitFor();
		await page.waitForTimeout(300);
		expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".gx-ch-side")))).toBe(true);
	}));

test("removing an attachment chip by keyboard keeps focus in the composer", () =>
	withChat(async (page) => {
		await page.route("**/gotham/api/chat/files?*", (route) => {
			const name = new URL(route.request().url()).searchParams.get("name") ?? "x";
			return route.fulfill({ json: { ...attachment, id: name, name } });
		});
		const panel = page.getByRole("region", { name: "Messages" });
		await panel.locator('input[type="file"]').setInputFiles([
			{ name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
			{ name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
		]);
		const first = panel.getByRole("button", { name: "Remove a.txt" });
		await first.waitFor();
		await first.focus();
		await first.press("Enter");
		const second = panel.getByRole("button", { name: "Remove b.txt" });
		await second.waitFor();
		expect(await second.evaluate((el) => el === document.activeElement)).toBe(true);
		await second.press("Enter");
		const draft = panel.getByRole("textbox", { name: "Message", exact: true });
		await page.waitForTimeout(150);
		expect(await draft.evaluate((el) => el === document.activeElement)).toBe(true);
	}));

test("removing your reaction keeps keyboard focus on the reaction row", () =>
	withChat(async (page) => {
		let reactions: Record<string, string[]> = { "👍": ["alex"], "🎉": ["ben"] };
		await page.route("**/gotham/api/v1/messages", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { data: [{ ...root, reactions }] } }) : route.fallback()));
		await page.route("**/gotham/api/chat/messages/*/reactions", (route) => {
			const body = route.request().postDataJSON();
			const users = (reactions[body.emoji] ?? []).filter((u) => u !== "alex");
			reactions = { ...reactions, [body.emoji]: body.on ? [...users, "alex"] : users };
			return route.fulfill({ json: { ...root, reactions } });
		});
		await page.reload();
		const panel = page.getByRole("region", { name: "Messages" });
		const mine = panel.getByRole("button", { name: "👍 1" });
		await mine.waitFor();
		await mine.focus();
		await mine.press("Enter");
		const other = panel.getByRole("button", { name: "🎉 1" });
		await page.waitForTimeout(300);
		expect(await mine.count()).toBe(0);
		expect(await other.evaluate((el) => el === document.activeElement)).toBe(true);
		await other.press("Enter");
		const joined = panel.getByRole("button", { name: "🎉 2" });
		await joined.waitFor();
		expect(await joined.evaluate((el) => el === document.activeElement)).toBe(true);
	}));

test("removing the last reaction moves focus to Add reaction", () =>
	withChat(async (page) => {
		await page.route("**/gotham/api/v1/messages", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { data: [{ ...root, reactions: { "🎉": ["alex"] } }] } }) : route.fallback()));
		await page.route("**/gotham/api/chat/messages/*/reactions", (route) => route.fulfill({ json: { ...root, reactions: {} } }));
		await page.reload();
		const panel = page.getByRole("region", { name: "Messages" });
		const only = panel.getByRole("button", { name: "🎉 1" });
		await only.waitFor();
		await only.focus();
		await only.press("Enter");
		await page.waitForTimeout(300);
		expect(await only.count()).toBe(0);
		expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Add reaction");
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".gx-ch-actions")))).toBe(true);
	}));

test("escape in the thread reply field closes the thread and returns to the room composer", () =>
	withChat(async (page) => {
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Reply in thread", { exact: true }).last().click();
		const thread = page.locator(".gx-ch-thread");
		const reply = thread.getByRole("textbox", { name: "Message", exact: true });
		await reply.waitFor();
		await reply.press("Escape");
		await thread.waitFor({ state: "detached", timeout: 3000 });
		const label = await page.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.closest(".gx-ch-room") ? "room" : "other"}`);
		expect(label).toBe("TEXTAREA:room");
	}));
