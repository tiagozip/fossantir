import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
if (!build.success) throw new AggregateError(build.logs, "Gotham build failed");
const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
const css = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
const fontFiles = ["63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23", "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11", "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"];
const fontBodies = new Map(await Promise.all(fontFiles.map(async (font) => [`${font}.woff2`, Buffer.from(await Bun.file(`bundles/frontend/${font}.woff2`).bytes())] as const)));
const faces = fontFiles.map((font, index) => `@font-face{font-family:source-sans-pro;font-weight:${[400, 600, 700][index]};src:url(/fonts/${font}.woff2)}`).join("");
const shell = `<!doctype html><html class="bp6-dark"><meta charset="utf-8"><style>${faces}</style><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>`;
const fontRoute = (path: string) => {
	const body = fontBodies.get(path.slice("/fonts/".length));
	return body ? { contentType: "font/woff2", body } : { status: 404 };
};

const withFrame = async (run: (page: Page, failures: { channels: boolean; messages: boolean }) => Promise<void>, channelName = "General") => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1094, height: 667 } });
		const failures = { channels: false, messages: false };
		const now = new Date().toISOString();
		const messages = Array.from({ length: 12 }, (_, index) => ({ id: `message-${index}`, channel: "general", author: "user", text: `Pinned update ${index}`, pinned: true, createdAt: now, updatedAt: now }));
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("http://localhost:8928/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: shell });
			if (path.startsWith("/fonts/")) return route.fulfill(fontRoute(path));
			if (path === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${blueprint}\n${css}` });
			if (path === "/gotham/api/v1/channels") return failures.channels ? route.fulfill({ status: 503, json: { error: "Unavailable" } }) : route.fulfill({ json: { data: [{ id: "general", name: channelName, kind: "channel" }] } });
			if (path === "/gotham/api/v1/messages") return failures.messages ? route.fulfill({ status: 503, json: { error: "Unavailable" } }) : route.fulfill({ json: { data: messages } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "user", displayName: "User", initials: "U", isAdmin: true } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8928/workspace/gothamChatApp");
		expect(await page.evaluate(async () => (await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)))).every((matches) => matches.some((face) => face.status === "loaded")))).toBe(true);
		await page.getByRole("button", { name: "Close panel" }).click();
		await run(page, failures);
	} finally {
		await browser.close();
	}
};

test("chat pin and channel menus fit and scroll in a short frame", async () => {
	await withFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 200 });
		for (const [trigger, content] of [["Pinned messages", ".gx-ch-pins"], ["Channel actions", ".gx-ch-channel-menu"]]) {
			await page.getByRole("button", { name: trigger, exact: true }).click();
			await page.locator(content).waitFor();
			await page.waitForFunction(() => {
				const rect = document.querySelector(".bp6-popover-content")?.getBoundingClientRect();
				return rect && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
			});
			const box = await page.locator(".bp6-popover-content").boundingBox();
			if (!box) throw new Error("Popover missing");
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(320);
			expect(box.y).toBeGreaterThanOrEqual(0);
			expect(box.y + box.height).toBeLessThanOrEqual(200);
			const scrolling = await page.locator(content).evaluate((element) => element.scrollHeight > element.clientHeight);
			expect(scrolling).toBe(true);
			if (trigger === "Pinned messages") {
				expect(await page.locator(".gx-ch-pin").count()).toBe(12);
				await page.locator(".gx-ch-pin").last().click();
			} else {
				await page.locator(content).getByText("Delete channel", { exact: true }).scrollIntoViewIfNeeded();
				await page.locator(content).getByText("Delete channel", { exact: true }).click();
				await page.getByRole("button", { name: "Cancel", exact: true }).click();
			}
			await page.locator(content).waitFor({ state: "hidden" });
		}
	});
});

test("chat message menu fits and reaches delete in a short frame", async () => {
	await withFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 200 });
		await page.locator(".gx-ch-msg").last().waitFor();
		await page.locator(".gx-ch-msg").last().click({ button: "right", position: { x: 12, y: 8 } });
		const messageMenu = page.locator(".gx-ch-message-menu");
		await messageMenu.waitFor();
		const messageBox = await messageMenu.boundingBox();
		if (!messageBox) throw new Error("Message menu missing");
		expect(messageBox.x).toBeGreaterThanOrEqual(0);
		expect(messageBox.x + messageBox.width).toBeLessThanOrEqual(320);
		expect(messageBox.y).toBeGreaterThanOrEqual(0);
		expect(messageBox.y + messageBox.height).toBeLessThanOrEqual(200);
		expect(await messageMenu.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		await messageMenu.getByText("Delete message", { exact: true }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
		await messageMenu.waitFor({ state: "hidden" });
	});
});

test("chat gives message search room in the compact toolbar", async () => {
	await withFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 500 });
		await page.getByRole("button", { name: "Search messages", exact: true }).click();
		const search = page.getByRole("textbox", { name: "Search messages", exact: true });
		expect((await search.boundingBox())?.width).toBeGreaterThanOrEqual(70);
		await search.fill("Pinned update 11");
		expect(await page.locator(".gx-ch-msg").count()).toBe(1);
		expect(await page.locator(".gx-ch-msg").innerText()).toContain("Pinned update 11");
		await search.press("Escape");
		expect(await page.locator(".gx-ch-head-text").isVisible()).toBe(true);
		expect(await page.getByRole("button", { name: "Search messages", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
	});
});

for (const appearance of ["default", "europa"]) test(`${appearance} room search stays usable beside an open panel at tablet widths`, async () => {
	await withFrame(async (page) => {
		if (appearance === "europa") await page.goto("http://localhost:8928/workspace/gothamChatApp?appearance=europa");
		await page.getByRole("button", { name: "Shared files", exact: true }).click();
		await page.locator(".gx-ch-panel").waitFor();
		await page.getByRole("button", { name: "Search messages", exact: true }).click();
		const search = page.getByRole("textbox", { name: "Search messages", exact: true });
		for (const width of [701, 720, 760, 820, 900]) {
			await page.setViewportSize({ width, height: 600 });
			const textWidth = await search.evaluate((element) => {
				const style = getComputedStyle(element);
				return element.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
			});
			expect(textWidth).toBeGreaterThanOrEqual(32);
			const room = await page.locator(".gx-ch-room").boundingBox();
			const action = await page.getByRole("button", { name: "Channel actions", exact: true }).boundingBox();
			if (!room || !action) throw new Error("Room toolbar missing");
			expect(action.x + action.width).toBeLessThanOrEqual(room.x + room.width);
		}
		await search.fill("Pinned update 11");
		expect(await page.locator(".gx-ch-msg").count()).toBe(1);
	}, "VeryLongChannelNameForInvestigationAlpha");
});

test("chat keeps the panel and room actions in bounds with larger root text", async () => {
	await withFrame(async (page) => {
		await page.getByRole("button", { name: "Shared files", exact: true }).click();
		await page.locator(".gx-ch-panel").waitFor();
		for (const [width, height] of [[1094, 667], [701, 600], [320, 500]]) {
			await page.setViewportSize({ width, height });
			for (const size of [16, 24, 32]) {
				await page.evaluate((size) => { document.documentElement.style.fontSize = `${size}px`; }, size);
				const frame = await page.locator(".gx-ch-main").evaluate((element) => ({ available: element.clientWidth, used: element.scrollWidth }));
				expect(frame.used).toBeLessThanOrEqual(frame.available);
				const close = page.getByRole("button", { name: "Close panel", exact: true });
				const box = await close.boundingBox();
				if (!box) throw new Error("Panel close button missing");
				expect(box.x + box.width).toBeLessThanOrEqual(width);
			}
		}
		await page.getByRole("button", { name: "Close panel", exact: true }).click();
		await page.getByRole("button", { name: "Channel actions", exact: true }).click();
		await page.locator(".gx-ch-channel-menu").waitFor();
	});
});

test("chat multi-view toolbar contains its controls at compact widths", async () => {
	await withFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 500 });
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		await page.locator(".gx-ch-multi").waitFor();
		for (const width of [320, 480, 600]) {
			await page.setViewportSize({ width, height: 500 });
			const contained = await page.locator(".gx-ch-multi-toolbar").evaluate((element) => {
				const outer = element.getBoundingClientRect();
				return Array.from(element.children).every((child) => {
					const inner = child.getBoundingClientRect();
					return inner.top >= outer.top && inner.bottom <= outer.bottom && inner.left >= outer.left && inner.right <= outer.right;
				});
			});
			expect(contained).toBe(true);
		}
	});
});

test("chat load and retry callouts stay within a compact frame", async () => {
	await withFrame(async (page, failures) => {
		failures.messages = true;
		await page.setViewportSize({ width: 320, height: 500 });
		await page.reload();
		const alert = page.getByRole("alert").filter({ hasText: "Could not load messages" });
		await alert.waitFor();
		const alertBox = await alert.boundingBox();
		if (!alertBox) throw new Error("Message error missing");
		expect(alertBox.x).toBeGreaterThanOrEqual(112);
		expect(alertBox.x + alertBox.width).toBeLessThanOrEqual(320);
		expect(await alert.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		failures.channels = true;
		await page.reload();
		const initialError = page.getByRole("alert").filter({ hasText: "Chat failed to load" });
		await initialError.waitFor();
		const initialBox = await initialError.boundingBox();
		if (!initialBox) throw new Error("Initial channel error missing");
		expect(initialBox.x).toBeGreaterThanOrEqual(0);
		expect(initialBox.x + initialBox.width).toBeLessThanOrEqual(320);
		failures.channels = false;
		failures.messages = false;
		await initialError.getByRole("button", { name: "Try again", exact: true }).click();
		await page.locator(".gx-ch-room").waitFor();
		expect(await initialError.count()).toBe(0);
	});
});

test("chat share dialog fits and scrolls in a short frame", async () => {
	await withFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 200 });
		await page.evaluate(() => {
			const room = document.querySelector(".gx-ch-room");
			if (!room) throw new Error("Room missing");
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=example`);
			room.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
		});
		const share = page.locator(".gx-ch-share");
		await share.waitFor();
		await page.waitForFunction(() => {
			const rect = document.querySelector(".gx-ch-share")?.getBoundingClientRect();
			return rect && rect.top >= 0 && rect.bottom <= innerHeight;
		});
		const shareBox = await share.boundingBox();
		if (!shareBox) throw new Error("Share dialog missing");
		expect(shareBox.x).toBeGreaterThanOrEqual(0);
		expect(shareBox.x + shareBox.width).toBeLessThanOrEqual(320);
		expect(shareBox.y + shareBox.height).toBeLessThanOrEqual(200);
		expect(await share.locator(".bp6-dialog-body").evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		await share.getByRole("textbox", { name: "Message (Optional)", exact: true }).fill("Short viewport share");
		await share.getByRole("button", { name: "Cancel", exact: true }).click();
		await share.waitFor({ state: "hidden" });
	});
});
