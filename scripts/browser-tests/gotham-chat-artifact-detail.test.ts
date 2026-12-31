import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";
import { chatDetailFontCss } from "./chat-detail-fonts";

test("chat artifact preview reads saved title and owner without inventing metadata", async () => {
	const build = await Bun.build({
		entrypoints: [join(import.meta.dir, "../../web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	const script = build.outputs.find((asset) => asset.path.endsWith(".js"));
	const styles = build.outputs.find((asset) => asset.path.endsWith(".css"));
	if (!script || !styles) throw new Error("Missing Gotham assets");
	const blueprint = await Bun.file(join(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const fonts = await chatDetailFontCss();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1662, height: 1080 } });
		const requests: string[] = [];
		const deck = { id: "deck/a", title: "Paraguay investigation", owner: "alex", classification: "Public", slides: [] };
		let missingRequests = 0;
		let otherRequests = 0;
		let releaseOther: () => void = () => undefined;
		const otherReady = new Promise<void>((resolve) => { releaseOther = resolve; });
		let failRetry = true;
		let releaseRetry: () => void = () => undefined;
		const retryReady = new Promise<void>((resolve) => { releaseRetry = resolve; });

		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("http://localhost:8929/**", async (route) => {
			const { pathname } = new URL(route.request().url());
			if (pathname === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>' });
			if (pathname === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: await script.text() });
			if (pathname === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${fonts}\n${blueprint}\n${await styles.text()}` });
			if (pathname === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "general", name: "General", kind: "channel" }] } });
			if (pathname === "/gotham/api/v1/messages") return route.fulfill({ json: { data: ["deck/a", "missing", "other"].map((id) => ({ id, channel: "general", author: "alex", text: `http://localhost:8929/workspace/slidesHomeApp?deck=${encodeURIComponent(id)}`, createdAt: "2025-06-01T10:00:00Z" })).concat({ id: "object", channel: "general", author: "alex", text: "http://localhost:8929/workspace/dossier?object=airports%2FAAA", createdAt: "2025-06-01T10:00:00Z" }, { id: "percent", channel: "general", author: "alex", text: "http://localhost:8929/workspace/gaiaHomeApp?filter=100%25", createdAt: "2025-06-01T10:00:00Z" }, { id: "external", channel: "general", author: "alex", text: "https://example.com/report", createdAt: "2025-06-01T10:00:00Z" }) } });
			if (pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "alex", displayName: "Alex", initials: "AX" } });
			if (pathname === "/gotham/api/unfurl") return route.fulfill({ json: { data: { url: "https://example.com/report", site: "Example", title: "Example report", description: "Example description" } } });
			if (pathname === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { alex: { id: "alex", displayName: "Alex", initials: "AX" } } } });
			if (pathname === "/gotham/api/v1/decks/deck%2Fa") {
				requests.push(pathname);
				return route.fulfill({ json: deck });
			}
			if (pathname === "/gotham/api/v1/decks/other") {
				otherRequests += 1;
				if (otherRequests === 1) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
				await otherReady;
				return route.fulfill({ json: { id: "other", title: "Other recovered attachment", slides: [] } });
			}
			if (pathname === "/gotham/api/v1/decks/missing") {
				missingRequests += 1;
				if (missingRequests === 1) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
				await retryReady;
				if (failRetry) return route.fulfill({ status: 503, json: { error: "Still unavailable" } });
				return route.fulfill({ json: { id: "missing", title: "Recovered attachment", slides: [] } });
			}
			if (pathname === "/api/v2/ontologies/fossantir/objectTypes") return route.fulfill({ status: 503, json: { error: "Unavailable" } });
			if (pathname === "/api/v2/ontologies/fossantir/objects/airports/AAA") return route.fulfill({ json: { __apiName: "airports", __primaryKey: "AAA", name: "Sample airport" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8929/workspace/gothamChatApp");
		expect(await page.evaluate(async () => {
			const faces = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 13px source-sans-pro`)));
			return faces.every((loaded) => loaded.length > 0 && loaded.every((face) => face.status === "loaded"));
		})).toBe(true);
		const generic = page.locator('.gx-ch-embed-app[href$="filter=100%25"]');
		await generic.waitFor();
		expect(await generic.locator(".gx-ch-muted").textContent()).toBe("100%");
		const object = page.locator(".gx-ch-embed-app").getByText("Sample airport", { exact: true });
		await object.waitFor();
		expect(await object.locator("xpath=ancestor::a").getAttribute("href")).toContain("object=airports%2FAAA");
		const card = page.locator('.gx-ch-artifact[href$="deck=deck%2Fa"]');
		await card.getByText("by Alex", { exact: true }).waitFor();
		expect(requests).toEqual(["/gotham/api/v1/decks/deck%2Fa"]);
		expect(await card.getAttribute("href")).toBe("http://localhost:8929/workspace/slidesHomeApp?deck=deck%2Fa");
		expect(await card.locator(".gx-ch-artifact-title").getAttribute("title")).toBe("Paraguay investigation");
		expect(await card.locator(".gx-ch-card-body").textContent()).toBe("Paraguay investigationby AlexPublic");
		const previewLabel = await card.locator(".gx-ch-artifact-preview").evaluate((preview) => {
			const text = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
			const first = text.nextNode();
			const second = text.nextNode();
			if (!first || !second) throw new Error("Missing preview lines");
			const bounds = (node: Node) => {
				const range = document.createRange();
				range.selectNodeContents(node);
				return range.getBoundingClientRect();
			};
			const top = bounds(first);
			const bottom = bounds(second);
			const center = (box: DOMRect) => box.left + box.width / 2;
			return {
				label: preview.innerText,
				pitch: bottom.top - top.top,
				centered: [top, bottom].every((box) => Math.abs(center(box) - center(preview.getBoundingClientRect())) < 1),
			};
		});
		expect(previewLabel).toEqual({ label: "Preview is\nunavailable", pitch: 24, centered: true });
		expect(await card.evaluate((element) => {
			const box = element.getBoundingClientRect();
			const preview = element.querySelector(".gx-ch-artifact-preview")?.getBoundingClientRect();
			if (!preview) throw new Error("Missing preview");
			return { width: box.width, height: box.height, previewWidth: preview.width, inside: preview.right <= box.right };
		})).toEqual({ width: 551, height: 120, previewWidth: 126, inside: true });
		const missing = page.locator('.gx-ch-artifact[href$="deck=missing"]');
		await missing.getByText("Attachment unavailable", { exact: true }).waitFor();
		expect(await missing.locator(".gx-ch-card-body").textContent()).toBe("Attachment unavailable");
		expect(await missing.locator(".gx-ch-muted").count()).toBe(0);
		const retry = page.locator(".gx-ch-artifact-wrap").filter({ has: missing }).getByRole("button", { name: "Retry attachment", exact: true });
		expect(await retry.evaluate((element) => element.closest("a") === null)).toBe(true);
		await retry.focus();
		await retry.press("Enter");
		await page.waitForFunction(() => document.querySelector('.gx-ch-artifact[href$="deck=missing"]')?.parentElement?.querySelector(".gx-ch-artifact-retry")?.getAttribute("aria-disabled") === "true");
		await retry.press("Enter");
		expect(missingRequests).toBe(2);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		const search = page.getByRole("textbox", { name: "Search channels", exact: true });
		await search.focus();
		releaseRetry();
		await page.waitForFunction(() => document.querySelector('.gx-ch-artifact[href$="deck=missing"]')?.parentElement?.querySelector(".gx-ch-artifact-retry")?.getAttribute("aria-disabled") === "false");
		expect(await search.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await missing.locator(".gx-ch-muted").count()).toBe(0);
		failRetry = false;
		await retry.focus();
		await retry.press("Enter");
		await page.locator(".gx-ch-artifact").getByText("Recovered attachment", { exact: true }).waitFor();
		expect(missingRequests).toBe(3);
		expect(await retry.count()).toBe(0);
		expect(await page.evaluate(() => document.activeElement?.classList.contains("gx-ch-artifact"))).toBe(true);
		expect(new URL(page.url()).pathname).toBe("/workspace/gothamChatApp");
		const other = page.locator('.gx-ch-artifact[href$="deck=other"]');
		const otherRetry = page.locator(".gx-ch-artifact-wrap").filter({ has: other }).getByRole("button", { name: "Retry attachment", exact: true });
		await otherRetry.focus();
		await otherRetry.press("Enter");
		await page.waitForFunction(() => document.querySelector('.gx-ch-artifact[href$="deck=other"]')?.parentElement?.querySelector(".gx-ch-artifact-retry")?.getAttribute("aria-disabled") === "true");
		await search.focus();
		releaseOther();
		await other.getByText("Other recovered attachment", { exact: true }).waitFor();
		expect(await search.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(otherRequests).toBe(2);
		await page.setViewportSize({ width: 600, height: 800 });
		const longText = "S".repeat(400);
		deck.title = longText;
		deck.classification = longText;
		await page.reload();
		await card.locator(".gx-ch-artifact-title").filter({ hasText: longText }).waitFor();
		expect(await card.locator(".gx-ch-artifact-title").evaluate((element) => {
			const style = getComputedStyle(element);
			return { ellipsis: style.textOverflow, clipped: element.scrollWidth > element.clientWidth, title: element.getAttribute("title") };
		})).toEqual({ ellipsis: "ellipsis", clipped: true, title: longText });
		expect(await card.evaluate((element) => {
			const box = element.getBoundingClientRect();
			const preview = element.querySelector(".gx-ch-artifact-preview")?.getBoundingClientRect();
			if (!preview) throw new Error("Missing preview");
			return { overflow: element.scrollWidth - element.clientWidth, previewInside: preview.right <= box.right };
		})).toEqual({ overflow: 0, previewInside: true });
		const external = page.locator('a.gx-ch-embed[href="https://example.com/report"]');
		await external.locator(".gx-ch-embed-text").evaluate((element) => {
			for (const child of element.children) child.textContent = "long-unbroken-preview-metadata-".repeat(50);
		});
		for (const width of [320, 600, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			expect(await external.evaluate((element) => {
				const body = element.querySelector(".gx-ch-embed-text");
				if (!body) throw new Error("Missing external preview");
				return { overflow: body.scrollWidth - body.clientWidth, contained: body.getBoundingClientRect().right <= element.getBoundingClientRect().right };
			})).toEqual({ overflow: 0, contained: true });
		}
	} finally {
		await browser.close();
	}
});
