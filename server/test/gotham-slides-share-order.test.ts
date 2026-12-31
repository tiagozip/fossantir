import { expect, test } from "bun:test";
import { chromium } from "playwright";

for (const denyB of [false, true]) {
	test(`a deferred Share cannot overwrite a newer ${denyB ? "denied" : "successful"} Share`, async () => {
		const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
		expect(build.success).toBe(true);
		const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
		const decks = ["a", "b"].map((id) => ({ id: `deck-${id}`, title: `Briefing ${id.toUpperCase()}`, slides: [{ id: `s-${id}`, kind: "text", title: `Slide ${id.toUpperCase()}`, body: "" }], updatedAt: "2026-01-01T00:00:00Z" }));
		const server = Bun.serve({ port: 0, fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
			const deck = decks.find((item) => path === `/gotham/api/v1/decks/${item.id}`);
			if (deck) return Response.json(deck);
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		} });
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.addInitScript((denyB) => {
				const a = Promise.withResolvers<void>();
				const fixture = { startedA: false, finishA: a.resolve, clipboard: "", calls: [] as string[] };
				Object.assign(window, { shareClipboard: fixture });
				Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => {
					fixture.calls.push(new URL(text).searchParams.get("deck") ?? "");
					if (new URL(text).searchParams.get("deck") === "deck-a") {
						fixture.startedA = true;
						await a.promise;
					} else if (denyB) throw new Error("denied");
					fixture.clipboard = text;
				} } });
			}, denyB);
			await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`, { waitUntil: "domcontentloaded" });
			const share = page.getByRole("button", { name: "Share", exact: true });
			const status = page.locator(".gx-sl-status");
			await share.click();
			await page.waitForFunction(() => (window as unknown as { shareClipboard: { startedA: boolean } }).shareClipboard.startedA);
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			await page.getByRole("menuitem", { name: "Briefing B", exact: true }).click();
			await page.waitForFunction(() => (document.querySelector("#gx-sl-f-title") as HTMLInputElement)?.value === "Slide B");
			expect(await share.isEnabled()).toBe(true);
			const savedB = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/decks/deck-b"));
			await share.click();
			await savedB;
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			expect(await page.getByRole("status").textContent()).toBe("Sharing link…");
			expect(await share.isDisabled()).toBe(true);
			expect(await share.getAttribute("aria-busy")).toBe("true");
			expect(await page.evaluate(() => (window as unknown as { shareClipboard: { calls: string[] } }).shareClipboard.calls)).toEqual(["deck-a"]);
			const feedback = denyB ? "Could not copy link. Copy the page address to share." : "Link copied.";
			await page.evaluate(() => (window as unknown as { shareClipboard: { finishA: () => void } }).shareClipboard.finishA());
			await page.getByText(feedback, { exact: true }).waitFor();
			expect(await share.isEnabled()).toBe(true);
			expect(await share.getAttribute("aria-busy")).toBe("false");
			expect(await status.textContent()).toBe(feedback);
			expect(await page.evaluate(() => (window as unknown as { shareClipboard: { calls: string[] } }).shareClipboard.calls)).toEqual(["deck-a", "deck-b"]);
			const clipboard = await page.evaluate(() => (window as unknown as { shareClipboard: { clipboard: string } }).shareClipboard.clipboard);
			expect(new URL(clipboard).searchParams.get("deck")).toBe(denyB ? "deck-a" : "deck-b");
		} finally {
			await browser.close();
			server.stop(true);
		}
	});
}
