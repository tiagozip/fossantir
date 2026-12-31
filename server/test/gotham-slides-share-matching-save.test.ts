import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { slidesPptx } from "../lib/gotham-slides-export";

test("Share reuses the matching save held by PowerPoint export", async () => {
	const build = await Bun.build({
		entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`],
		target: "browser",
		define: { "process.env.NODE_ENV": '"production"' },
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = {
		id: "deck-a",
		title: "Briefing A",
		slides: [{ id: "slide-a", kind: "text", title: "Slide A", body: "Original body" }],
		revision: 1,
		updatedAt: "2026-01-01T00:00:00Z",
	};
	const deckPath = `/gotham/api/v1/decks/${deck.id}`;
	const releaseSave = Promise.withResolvers<void>();
	const puts: string[] = [];
	const exportedBodies: string[] = [];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
			if (path === deckPath) {
				if (request.method === "PUT") {
					const update = await request.json();
					puts.push(update.slides[0].body);
					if (puts.length > 1) return new Response(null, { status: 503 });
					await releaseSave.promise;
					Object.assign(deck, update, { revision: deck.revision + 1 });
				}
				return Response.json(deck);
			}
			if (path === `${deckPath}/export/pptx`) {
				exportedBodies.push(deck.slides[0].body);
				return new Response(slidesPptx(deck.title, deck.slides), {
					headers: { "content-type": "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
				});
			}
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', {
				headers: { "content-type": "text/html" },
			});
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
		await page.clock.pauseAt(new Date("2026-01-02T00:00:00Z"));
		const copied: string[] = [];
		await page.exposeFunction("recordShareLink", (href: string) => {
			copied.push(href);
		});
		await page.addInitScript(() => {
			const { recordShareLink } = window as unknown as { recordShareLink: (href: string) => Promise<void> };
			Object.defineProperty(navigator, "clipboard", { value: { writeText: recordShareLink } });
		});
		const href = `http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=${deck.id}`;
		await page.goto(href);
		await page.locator("#gx-sl-f-body").fill("Edited body");
		await page.getByRole("button", { name: "Export", exact: true }).click();
		const saving = page.waitForRequest((request) => request.method() === "PUT" && new URL(request.url()).pathname === deckPath);
		await page.getByRole("menuitem", { name: /^PowerPoint/ }).click();
		expect((await saving).postDataJSON().slides[0].body).toBe("Edited body");

		const share = page.getByRole("button", { name: "Share", exact: true });
		await share.click();
		await share.and(page.locator('[aria-busy="true"]')).waitFor();
		expect(copied).toEqual([]);
		expect(exportedBodies).toEqual([]);

		const download = page.waitForEvent("download");
		releaseSave.resolve();
		await share.and(page.locator('[aria-busy="false"]')).waitFor();
		expect((await download).suggestedFilename()).toBe("Briefing A.pptx");
		expect(puts).toEqual(["Edited body"]);
		expect(copied).toEqual([href]);
		expect(await page.getByText("Link copied.", { exact: true }).isVisible()).toBe(true);
		expect(exportedBodies).toEqual(["Edited body"]);
	} finally {
		releaseSave.resolve();
		await browser.close();
		server.stop(true);
	}
});
