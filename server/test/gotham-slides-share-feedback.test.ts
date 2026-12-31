import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

type ClipboardGate = { calls: string[]; resolve: () => void; reject: () => void };
const clipboardGate = (page: Page) => page.addInitScript(() => {
	const held = Promise.withResolvers<void>();
	const gate: ClipboardGate = { calls: [], resolve: held.resolve, reject: () => held.reject(new Error("denied")) };
	Object.assign(window, { clipboardGate: gate });
	Object.defineProperty(navigator, "clipboard", { value: { writeText: async (href: string) => {
		gate.calls.push(new URL(href).searchParams.get("deck") ?? "");
		if (gate.calls.length === 1) await held.promise;
	} } });
});
const settleCopy = (page: Page, deny: boolean) => page.evaluate((deny) => {
	const { clipboardGate } = window as unknown as { clipboardGate: ClipboardGate };
	if (deny) clipboardGate.reject();
	else clipboardGate.resolve();
}, deny);
const copyStarted = (page: Page) => page.waitForFunction(() => (window as unknown as { clipboardGate: ClipboardGate }).clipboardGate.calls.length === 1);
const openDeck = async (page: Page, name: string) => {
	await page.getByRole("button", { name: "Decks", exact: true }).click();
	await page.getByRole("menuitem", { name: `Briefing ${name}`, exact: true }).click();
	await page.waitForFunction((title) => document.querySelector<HTMLInputElement>("#gx-sl-f-title")?.value === title, `Slide ${name}`);
};
const fixture = async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const decks = ["a", "b"].map((id) => ({ id: `deck-${id}`, title: `Briefing ${id.toUpperCase()}`, slides: [{ id: `slide-${id}`, kind: "text", title: `Slide ${id.toUpperCase()}`, body: "Original" }], revision: 1, updatedAt: "2026-01-01T00:00:00Z" }));
	const exportGate = Promise.withResolvers<void>();
	const exportStarted = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a/export/pptx") {
			exportStarted.resolve();
			await exportGate.promise;
			return new Response("unavailable", { status: 503 });
		}
		const deck = decks.find((item) => path === `/gotham/api/v1/decks/${item.id}`);
		if (deck) {
			if (request.method === "DELETE") return new Response("unavailable", { status: 503 });
			if (request.method === "PUT") {
				const revision = deck.revision + 1;
				Object.assign(deck, await request.json(), { revision, updatedAt: new Date(Date.UTC(2026, 0, 1, 0, revision)).toISOString() });
			}
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	const page = await browser.newPage();
	await clipboardGate(page);
	await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
	await page.locator("#gx-sl-f-title").waitFor();
	return { page, exportGate, exportStarted, close: async () => { exportGate.resolve(); await browser.close(); server.stop(true); } };
};

const copyFirstLink = async (page: Page) => {
	await page.getByRole("button", { name: "Share", exact: true }).click();
	await copyStarted(page);
	await settleCopy(page, false);
	await page.getByText("Link copied.", { exact: true }).waitFor();
};

const deckRequest = (page: Page, method: string) => page.waitForResponse((response) => response.request().method() === method && new URL(response.url()).pathname === "/gotham/api/v1/decks/deck-a");

test("returning to A after sharing B does not show A's old copy confirmation", async () => {
	const { page, close } = await fixture();
	try {
		await copyFirstLink(page);
		await openDeck(page, "B");
		await page.getByRole("button", { name: "Share", exact: true }).click();
		const copied = page.getByText("Link copied.", { exact: true });
		await copied.waitFor();
		expect(await page.evaluate(() => (window as unknown as { clipboardGate: ClipboardGate }).clipboardGate.calls)).toEqual(["deck-a", "deck-b"]);
		await openDeck(page, "A");
		expect(await copied.count()).toBe(0);
	} finally { await close(); }
});

test("saving an unchanged deck after Share shows the new save confirmation", async () => {
	const { page, close } = await fixture();
	try {
		await copyFirstLink(page);
		const saving = deckRequest(page, "PUT");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		const response = await saving;
		expect(response.ok()).toBe(true);
		const { revision, updatedAt } = await response.json();
		expect(revision).toBe(3);
		const savedAt = await page.evaluate((date) => `Saved at ${new Date(date).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, updatedAt);
		await page.getByText(savedAt, { exact: true }).waitFor({ timeout: 3000 });
		expect(await page.getByText("Link copied.", { exact: true }).count()).toBe(0);
	} finally { await close(); }
});

test("a failed deck deletion after Share shows the delete error", async () => {
	const { page, close } = await fixture();
	try {
		await copyFirstLink(page);
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete deck", exact: true }).click();
		const deleting = deckRequest(page, "DELETE");
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete deck", exact: true }).click();
		expect((await deleting).status()).toBe(503);
		await page.getByRole("alert").filter({ hasText: "Could not delete deck. Try again." }).waitFor({ timeout: 3000 });
		expect(await page.getByText("Link copied.", { exact: true }).count()).toBe(0);
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Slide A");
	} finally { await close(); }
});

test("clipboard denial settled while another deck is active remains on its source deck", async () => {
	const { page, close } = await fixture();
	try {
		const share = page.getByRole("button", { name: "Share", exact: true });
		await share.click();
		await copyStarted(page);
		await openDeck(page, "B");
		await settleCopy(page, true);
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await page.getByText("Could not copy link. Copy the page address to share.", { exact: true }).count()).toBe(0);
		expect(await share.isEnabled()).toBe(true);
		await openDeck(page, "A");
		await share.and(page.locator('[aria-busy="false"]')).waitFor();
		await page.getByRole("alert").filter({ hasText: "Could not copy link." }).waitFor({ timeout: 1500 });
		await share.click();
		await page.getByText("Link copied.", { exact: true }).waitFor();
		expect(await page.getByRole("alert").count()).toBe(0);
	} finally { await close(); }
});

for (const failureDuringShare of [false, true]) {
	test(`Share success preserves an export failure ${failureDuringShare ? "settled during" : "present before"} Share`, async () => {
		const { page, exportGate, exportStarted, close } = await fixture();
		try {
			await page.getByRole("button", { name: "Export", exact: true }).click();
			await page.getByRole("menuitem", { name: /^PowerPoint/ }).click();
			await exportStarted.promise;
			const failure = page.getByRole("alert").filter({ hasText: "Could not export deck. Try again." });
			if (!failureDuringShare) { exportGate.resolve(); await failure.waitFor(); }
			const share = page.getByRole("button", { name: "Share", exact: true });
			await share.click();
			await copyStarted(page);
			if (failureDuringShare) { exportGate.resolve(); await failure.waitFor(); }
			expect(await failure.isVisible()).toBe(true);
			expect(await share.getAttribute("aria-busy")).toBe("true");
			expect(await page.getByText("Sharing link…", { exact: true }).isVisible()).toBe(true);
			await settleCopy(page, false);
			await share.and(page.locator('[aria-busy="false"]')).waitFor();
			await page.getByText("Link copied.", { exact: true }).waitFor();
			expect(await failure.isVisible()).toBe(true);
			expect(await page.getByRole("alert").count()).toBe(1);
		} finally { await close(); }
	});
}

test("settled Share feedback cannot reappear over newer edits even after restoring the original content", async () => {
	const { page, close } = await fixture();
	try {
		const share = page.getByRole("button", { name: "Share", exact: true });
		await share.click();
		await copyStarted(page);
		await page.locator("#gx-sl-f-body").fill("Newer edit");
		await page.locator("#gx-sl-f-body").fill("Original");
		await settleCopy(page, true);
		await share.and(page.locator('[aria-busy="false"]')).waitFor();
		expect(await page.getByText("Could not copy link. Copy the page address to share.", { exact: true }).count()).toBe(0);
		expect(await page.locator("#gx-sl-f-body").inputValue()).toBe("Original");
	} finally { await close(); }
});
