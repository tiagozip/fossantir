import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const peer = { id: "peer", displayName: "Alex Morgan", initials: "AM" };

for (const europa of [false, true]) {
	test(`${europa ? "Europa" : "default"} typing dots keep their own color under reduced motion`, async () => {
		await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await page.emulateMedia({ reducedMotion: "reduce" });
			await page.routeWebSocket("**/gotham/ws/chat", (socket) => {
				setTimeout(() => socket.send(JSON.stringify({ type: "typing", channel: "fixture-room", user: peer.id, ms: 60000 })), 800);
			});
			await page.route("**/gotham/api/users/resolve*", (route) => route.fulfill({ json: { data: { peer } } }));
			await page.route("**/gotham/api/chat/typing*", (route) => route.fulfill({ json: { data: [peer.id] } }));
			await page.goto(`http://localhost:8930/workspace/gothamChatApp${europa ? "?appearance=europa" : ""}`);
			const dot = page.locator(".gx-ch-typing-dots i").first();
			await dot.waitFor();
			const style = await dot.evaluate((el) => ({ animation: getComputedStyle(el).animationName, background: getComputedStyle(el).backgroundColor }));
			expect(style.animation).toBe("none");
			expect(style.background).toBe(europa ? "rgb(214, 216, 218)" : "rgb(143, 153, 168)");
		});
	}, 180_000);
}

for (const europa of [false, true]) {
	test(`${europa ? "Europa" : "default"} typing dots stay visible in forced colors`, async () => {
		await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await page.emulateMedia({ forcedColors: "active" });
			await page.routeWebSocket("**/gotham/ws/chat", (socket) => {
				setTimeout(() => socket.send(JSON.stringify({ type: "typing", channel: "fixture-room", user: peer.id, ms: 60000 })), 800);
			});
			await page.route("**/gotham/api/users/resolve*", (route) => route.fulfill({ json: { data: { peer } } }));
			await page.route("**/gotham/api/chat/typing*", (route) => route.fulfill({ json: { data: [peer.id] } }));
			await page.goto(`http://localhost:8930/workspace/gothamChatApp${europa ? "?appearance=europa" : ""}`);
			const dot = page.locator(".gx-ch-typing-dots i").first();
			await dot.waitFor();
			const seen = await dot.evaluate((el) => ({ dot: getComputedStyle(el).backgroundColor, canvas: getComputedStyle(document.body).backgroundColor, text: getComputedStyle(document.body).color }));
			expect(seen.dot).not.toBe(seen.canvas);
			expect(seen.dot).toBe(seen.text);
		});
	}, 180_000);
}
