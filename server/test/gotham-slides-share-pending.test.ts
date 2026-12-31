import { expect, test } from "bun:test";
import { chromium } from "playwright";

type ShareClipboard = { calls: string[]; rejectFirst: () => void };

test("returning to a pending Share reports its clipboard denial while another deck is still saving", async () => {
	const build = await Bun.build({
		entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`],
		target: "browser",
		define: { "process.env.NODE_ENV": '"production"' },
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const decks = ["A", "B"].map((name) => ({
		id: `deck-${name.toLowerCase()}`,
		title: `Briefing ${name}`,
		slides: [{ id: `slide-${name}`, kind: "text", title: `Slide ${name}`, body: "" }],
		updatedAt: "2026-01-01T00:00:00Z",
	}));
	const holdB = Promise.withResolvers<void>();
	const puts: string[] = [];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
			const deck = decks.find((item) => path === `/gotham/api/v1/decks/${item.id}`);
			if (deck) {
				if (request.method === "PUT") {
					puts.push(deck.id);
					if (deck.id === "deck-b") await holdB.promise;
				}
				return Response.json(deck);
			}
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', {
				headers: { "content-type": "text/html" },
			});
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const first = Promise.withResolvers<void>();
			const clipboard: ShareClipboard = { calls: [], rejectFirst: () => first.reject(new Error("denied")) };
			Object.assign(window, { shareClipboard: clipboard });
			Object.defineProperty(navigator, "clipboard", {
				value: {
					writeText: async (href: string) => {
						clipboard.calls.push(new URL(href).searchParams.get("deck") ?? "");
						if (clipboard.calls.length === 1) await first.promise;
					},
				},
			});
		});
		const openDeck = async (name: string) => {
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			await page.getByRole("menuitem", { name: `Briefing ${name}`, exact: true }).click();
			await page.waitForFunction((title) => document.querySelector<HTMLInputElement>("#gx-sl-f-title")?.value === title, `Slide ${name}`);
		};
		const share = page.getByRole("button", { name: "Share", exact: true });
		const status = page.locator(".gx-sl-status");
		const copied = page.getByText("Link copied.", { exact: true });
		const clipboardCalls = () => page.evaluate(() => (window as unknown as { shareClipboard: ShareClipboard }).shareClipboard.calls);
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`, { waitUntil: "domcontentloaded" });
		await share.click();
		await page.waitForFunction(() => (window as unknown as { shareClipboard: ShareClipboard }).shareClipboard.calls.length === 1);

		await openDeck("B");
		expect(await share.isEnabled()).toBe(true);
		const savingB = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith("/decks/deck-b"));
		await share.click();
		await savingB;

		await openDeck("A");
		expect(await share.getAttribute("aria-busy")).toBe("true");
		expect(await share.isDisabled()).toBe(true);
		expect(await status.textContent()).toBe("Sharing link…");
		await share.evaluate((button: HTMLButtonElement) => button.click());
		await page.evaluate(() => (window as unknown as { shareClipboard: ShareClipboard }).shareClipboard.rejectFirst());
		await page.locator('button[aria-busy="false"]').and(share).waitFor();
		expect(await share.isEnabled()).toBe(true);
		expect(await status.textContent()).toBe("Could not copy link. Copy the page address to share.");
		expect(await clipboardCalls()).toEqual(["deck-a"]);

		await openDeck("B");
		expect(await share.getAttribute("aria-busy")).toBe("true");
		expect(await share.isDisabled()).toBe(true);
		expect(await status.textContent()).toBe("Sharing link…");
		holdB.resolve();
		await copied.waitFor();
		expect(await share.isEnabled()).toBe(true);
		expect(puts).toEqual(["deck-a", "deck-b"]);

		await openDeck("A");
		await share.click();
		await copied.waitFor();
		expect(await share.isEnabled()).toBe(true);
		expect(await clipboardCalls()).toEqual(["deck-a", "deck-b", "deck-a"]);
	} finally {
		holdB.resolve();
		await browser.close();
		server.stop(true);
	}
});
