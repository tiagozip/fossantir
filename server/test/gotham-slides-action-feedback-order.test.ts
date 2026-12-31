import { beforeAll, expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

type FeedbackProbe = {
	clipboardCalls: string[];
	releaseClipboard: () => void;
	settled: string[];
};

const deckPath = "/gotham/api/v1/decks/deck-a";
const listPath = "/gotham/api/v1/decks";
const exportPath = `${deckPath}/export/pptx`;

let js: string;
beforeAll(async () => {
	const build = await Bun.build({
		entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`],
		target: "browser",
		define: { "process.env.NODE_ENV": '"production"' },
	});
	expect(build.success).toBe(true);
	const script = build.outputs.find((entry) => entry.path.endsWith(".js"));
	if (!script) throw new Error("Missing Slides fixture bundle");
	js = await script.text();
});

const fixture = async () => {
	const decks = ["a", "b"].map((id) => ({
		id: `deck-${id}`,
		title: `Briefing ${id.toUpperCase()}`,
		slides: [{ id: `slide-${id}`, kind: "text", title: `Slide ${id.toUpperCase()}`, body: "Original" }],
		revision: 1,
		updatedAt: "2026-01-01T00:00:00Z",
	}));
	const saveStarted = Promise.withResolvers<void>();
	const releaseSave = Promise.withResolvers<void>();
	const createStarted = Promise.withResolvers<void>();
	const releaseCreate = Promise.withResolvers<void>();
	const exportStarted = Promise.withResolvers<void>();
	const releaseExport = Promise.withResolvers<void>();
	const savedBodies: unknown[] = [];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
			if (path === listPath) {
				if (request.method === "POST") {
					createStarted.resolve();
					await releaseCreate.promise;
					return new Response("unavailable", { status: 503 });
				}
				return Response.json({ data: decks });
			}
			if (path === exportPath) {
				exportStarted.resolve();
				await releaseExport.promise;
				return new Response("unavailable", { status: 503 });
			}
			const deck = decks.find((item) => path === `${listPath}/${item.id}`);
			if (deck) {
				if (request.method === "PUT") {
					const update = await request.json();
					savedBodies.push(update);
					if (savedBodies.length === 2) {
						saveStarted.resolve();
						await releaseSave.promise;
					}
					const revision = deck.revision + 1;
					Object.assign(deck, update, { revision, updatedAt: new Date(Date.UTC(2026, 0, 1, 0, revision)).toISOString() });
				}
				return Response.json(deck);
			}
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	const page = await browser.newPage();
	await page.addInitScript(() => {
		const clipboard = Promise.withResolvers<void>();
		const probe: FeedbackProbe = { clipboardCalls: [], releaseClipboard: clipboard.resolve, settled: [] };
		Object.assign(window, { feedbackProbe: probe });
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: async (href: string) => { probe.clipboardCalls.push(href); await clipboard.promise; } },
		});
		const originalFetch = window.fetch;
		window.fetch = async (...args) => {
			const response = await originalFetch(...args);
			const method = args[1]?.method ?? "GET";
			const path = new URL(response.url).pathname;
			requestAnimationFrame(() => requestAnimationFrame(() => probe.settled.push(`${method} ${path}`)));
			return response;
		};
	});
	await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
	await page.locator("#gx-sl-f-title").waitFor();
	return {
		page, saveStarted, releaseSave, createStarted, releaseCreate, exportStarted, releaseExport, savedBodies,
		close: async () => {
			releaseSave.resolve();
			releaseCreate.resolve();
			releaseExport.resolve();
			await browser.close();
			server.stop(true);
		},
	};
};

const shareStarted = (page: Page) => page.waitForFunction(() => (window as unknown as { feedbackProbe: FeedbackProbe }).feedbackProbe.clipboardCalls.length === 1);
const releaseClipboard = (page: Page) => page.evaluate(() => (window as unknown as { feedbackProbe: FeedbackProbe }).feedbackProbe.releaseClipboard());
const settled = (page: Page, request: string, count = 1) => page.waitForFunction(({ request, count }) => (window as unknown as { feedbackProbe: FeedbackProbe }).feedbackProbe.settled.filter((key) => key === request).length >= count, { request, count });
const openDeck = async (page: Page, name: string) => {
	await page.getByRole("button", { name: "Decks", exact: true }).click();
	await page.getByRole("menuitem", { name: `Briefing ${name}`, exact: true }).click();
	await page.waitForFunction((title) => document.querySelector<HTMLInputElement>("#gx-sl-f-title")?.value === title, `Slide ${name}`);
};
const startShare = async (page: Page) => {
	await page.getByRole("button", { name: "Share", exact: true }).click();
	await shareStarted(page);
	expect(await page.getByRole("button", { name: "Share", exact: true }).getAttribute("aria-busy")).toBe("true");
};

test("a late Share clipboard completion cannot replace a later unchanged Save confirmation", async () => {
	const { page, saveStarted, releaseSave, savedBodies, close } = await fixture();
	try {
		await startShare(page);
		const saved = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === deckPath);
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await saveStarted.promise;
		expect(savedBodies).toHaveLength(2);
		expect(savedBodies[1]).toEqual({ ...(savedBodies[0] as object), revision: 2 });
		releaseSave.resolve();
		const response = await saved;
		expect(response.status()).toBe(200);
		const { updatedAt, revision } = await response.json();
		expect(revision).toBe(3);
		const savedAt = await page.evaluate((date) => `Saved at ${new Date(date).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, updatedAt);
		await settled(page, `PUT ${deckPath}`, 2);
		await releaseClipboard(page);
		await page.getByRole("button", { name: "Share", exact: true }).and(page.locator('[aria-busy="false"]')).waitFor();
		await page.getByText(savedAt, { exact: true }).waitFor({ timeout: 1500 });
		expect(await page.getByText("Link copied.", { exact: true }).count()).toBe(0);
		expect(await page.locator("#gx-sl-f-body").inputValue()).toBe("Original");
	} finally { await close(); }
});

test("a failed New deck after Link copied shows the newer creation error", async () => {
	const { page, createStarted, releaseCreate, close } = await fixture();
	try {
		await startShare(page);
		await releaseClipboard(page);
		await page.getByText("Link copied.", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "New deck", exact: true }).click();
		await createStarted.promise;
		const creating = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === listPath);
		releaseCreate.resolve();
		expect((await creating).status()).toBe(503);
		await settled(page, `POST ${listPath}`);
		await page.getByRole("alert").filter({ hasText: "Could not create deck. Try again." }).waitFor({ timeout: 1500 });
		expect(await page.getByText("Link copied.", { exact: true }).count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-a");
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Slide A");
	} finally { await close(); }
});

test("an export failure settled in the background is visible on returning to its source deck", async () => {
	const { page, exportStarted, releaseExport, close } = await fixture();
	try {
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await page.getByRole("menuitem", { name: /^PowerPoint/ }).click();
		await exportStarted.promise;
		await openDeck(page, "B");
		const exporting = page.waitForResponse((response) => new URL(response.url()).pathname === exportPath);
		releaseExport.resolve();
		expect((await exporting).status()).toBe(503);
		await settled(page, `GET ${exportPath}`);
		expect(await page.getByRole("alert").count()).toBe(0);
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Slide B");
		await openDeck(page, "A");
		await page.getByRole("alert").filter({ hasText: "Could not export deck. Try again." }).waitFor({ timeout: 1500 });
		await page.getByRole("button", { name: "Export", exact: true }).click();
		expect(await page.getByRole("menuitem", { name: /^PowerPoint/ }).getAttribute("aria-disabled")).not.toBe("true");
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-a");
	} finally { await close(); }
});
