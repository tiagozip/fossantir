import { expect, test } from "bun:test";
import { chromium } from "playwright";

const room = { id: "room", name: "General", kind: "channel", members: ["me", "p1", "p2"], createdAt: "2025-01-01T00:00:00Z" };
const peers = [
	{ id: "p1", displayName: "Alexandra Washington-Fitzgerald the third" },
	{ id: "p2", displayName: "Bartholomew Montgomery-Harrington junior" },
];

test("a long typing label is clamped with an ellipsis inside the composer margins", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		for (const europa of [false, true]) {
			for (const width of [320, 480]) {
				const page = await browser.newPage({ viewport: { width, height: 640 } });
				await page.routeWebSocket("**/gotham/ws/chat", (socket) => {
					socket.send(JSON.stringify({ type: "ready" }));
					setTimeout(() => {
						for (const peer of peers) socket.send(JSON.stringify({ type: "typing", channel: room.id, user: peer.id, ms: 60000 }));
					}, 600);
				});
				await page.route("**/*", (route) => {
					const path = new URL(route.request().url()).pathname;
					if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
					if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
					if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
					if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [room] } });
					if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
					if (path === "/gotham/api/users/resolve") return route.fulfill({ json: { data: Object.fromEntries(peers.map((peer) => [peer.id, peer])) } });
					return route.fulfill({ json: { data: [] } });
				});
				await page.goto(`http://localhost:8930/workspace/gothamChatApp${europa ? "?appearance=europa" : ""}`);
				const status = page.locator(".gx-ch-typing");
				await status.waitFor();
				await page.getByText("Alexandra Washington-Fitzgerald the third", { exact: false }).first().waitFor();
				const measured = await status.evaluate((element) => {
					const bounds = element.getBoundingClientRect();
					const label = [...element.querySelectorAll("span")].find((span) => span.textContent?.includes("typing"));
					return { right: bounds.right, docOver: document.documentElement.scrollWidth - document.documentElement.clientWidth, ellipsis: label ? getComputedStyle(label).textOverflow : "", clipped: label ? label.scrollWidth > label.clientWidth : false };
				});
				expect(measured.docOver).toBe(0);
				expect(measured.right).toBeLessThanOrEqual(width);
				if (!europa) {
					expect(measured.right).toBeLessThanOrEqual(width - 20);
					expect(measured.ellipsis).toBe("ellipsis");
					expect(measured.clipped).toBe(true);
				}
				await page.close();
			}
		}
	} finally {
		await browser.close();
	}
}, 120_000);
