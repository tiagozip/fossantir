import { expect, test } from "bun:test";
import { chromium } from "playwright";

const origin = "http://localhost:8930";

test("Europa shows the typing avatar above the composer and keeps appearance in the link", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Could not build Chat");
	const js = await bundle.text();
	const font = "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2";
	const face = `@font-face{font-family:source-sans-pro;font-weight:400;src:url(/${font})}`;
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((o) => o.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1662, height: 1080 }, reducedMotion: "reduce" });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		const peer = { id: "peer", displayName: "Alex Morgan", initials: "AM" };
		const room = { id: "room", name: "General", kind: "channel", members: [peer.id] };
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => {
			setTimeout(() => socket.send(JSON.stringify({ type: "typing", channel: room.id, user: peer.id, ms: 60000 })), 800);
		});
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: `<!doctype html><html class="bp6-dark"><meta charset="utf-8"><style>${face}</style><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>` });
			if (path === `/${font}`) return route.fulfill({ contentType: "font/woff2", body: Buffer.from(await Bun.file(`bundles/frontend/${font}`).bytes()) });
			if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [room] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Reviewer" } });
			if (path === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { peer } } });
			if (path === "/gotham/api/chat/typing") return route.fulfill({ json: { data: [peer.id] } });
			return route.fulfill({ json: { data: [] } });
		});
		for (const europa of [false, true]) {
			await page.goto(`${origin}/workspace/gothamChatApp${europa ? "?appearance=europa" : ""}`);
			const status = page.locator(".gx-ch-typing");
			await status.waitFor({ timeout: 5000 }).catch(async (error) => { throw new Error(`${error.message}\n${errors.join("\n")}\n${await page.locator("body").innerText()}`); });
			expect(await status.evaluate((node) => node.tagName)).toBe("OUTPUT");
			expect(await status.locator(".gx-avatar").count()).toBe(europa ? 1 : 0);
			expect(await status.locator(".gx-ch-typing-dots i").count()).toBe(3);
			expect((await status.textContent())?.endsWith(europa ? "is typing…" : "is typing")).toBe(true);
			expect(await new URL(page.url()).searchParams.get("appearance")).toBe(europa ? "europa" : null);
			if (europa) {
				expect(await status.evaluate((node) => node.nextElementSibling?.classList.contains("gx-ch-composer"))).toBe(true);
				const dots = status.locator(".gx-ch-typing-dots");
				const statusBox = await status.boundingBox();
				const dotsBox = await dots.boundingBox();
				if (!statusBox || !dotsBox) throw new Error("Typing dots missing");
				const roomBox = await page.getByRole("region", { name: "Messages", exact: true }).boundingBox();
				if (!roomBox) throw new Error("Room missing");
				expect(statusBox.x).toBe(roomBox.x);
				expect(dotsBox.x - statusBox.x).toBe(56);
				expect(dotsBox.y - statusBox.y).toBe(34);
				const labelBox = await status.locator(".gx-ch-typing-label").boundingBox();
				if (!labelBox) throw new Error("Typing label missing");
				expect(labelBox.y - statusBox.y).toBe(6);
				expect(labelBox.y + labelBox.height).toBeLessThan(dotsBox.y);
				expect(await dots.evaluate((node) => node.getAttribute("aria-hidden"))).toBe("true");
				await page.emulateMedia({ reducedMotion: "no-preference" });
				const animations = await dots.locator("i").evaluateAll((nodes) => nodes.map((node) => {
					const style = getComputedStyle(node);
					const animation = node.getAnimations()[0];
					const keyframes = animation?.effect instanceof KeyframeEffect ? animation.effect.getKeyframes() : [];
					return { name: style.animationName, delay: style.animationDelay, duration: style.animationDuration, width: style.width, opacity: keyframes.map((frame) => frame.opacity) };
				}));
				expect(animations.map((value) => value.name)).toEqual(["gx-ch-europa-dot", "gx-ch-europa-dot", "gx-ch-europa-dot"]);
				expect(animations.map((value) => value.delay)).toEqual(["0s", "0.167s", "0.334s"]);
				expect(animations.map((value) => value.duration)).toEqual(["1.4s", "1.4s", "1.4s"]);
				expect(animations.map((value) => value.opacity)).toEqual(Array.from({ length: 3 }, () => ["1", "0.62", "1", "1"]));
				expect(animations.map((value) => value.width)).toEqual(["7px", "7px", "7px"]);
				await page.emulateMedia({ reducedMotion: "reduce" });
			}
			const dir = process.env.CHAT_TYPING_CAPTURE;
			if (dir) {
				await page.evaluate(() => document.fonts.load('14px source-sans-pro'));
				await page.screenshot({ path: `${dir}/typing-${europa ? "after" : "before"}.png` });
				const box = await status.boundingBox();
				if (box) {
					if (!europa && box.y + 32 > 1080) await status.evaluate((node) => { node.style.bottom = "16px"; });
					const registered = await status.boundingBox();
					if (registered) await page.screenshot({ path: `${dir}/typing-crop-${europa ? "after" : "before"}.png`, clip: { x: registered.x + (europa ? 20 : 0), y: europa ? registered.y : registered.y - 16, width: 240, height: 48 } });
				}
			}
		}
	} finally {
		await browser.close();
	}
}, 60_000);
