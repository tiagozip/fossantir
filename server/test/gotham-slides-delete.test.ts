import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a failed deck deletion keeps the editor open and can be retried", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	const other = { id: "deck-b", title: "Other briefing", slides: [{ id: "s2", kind: "text", title: "Other", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	const allowDelete = Promise.withResolvers<void>();
	const deleteStarted = Promise.withResolvers<void>();
	let deletes = 0;
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck, other] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "DELETE") {
				deletes += 1;
				if (deletes === 1) return new Response("unavailable", { status: 503 });
				deleteStarted.resolve();
				await allowDelete.promise;
				return new Response(null, { status: 204 });
			}
			return Response.json(deck);
		}
		if (path === "/gotham/api/v1/decks/deck-b") return Response.json(other);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete deck" }).click();
		const confirm = page.getByRole("alertdialog");
		await confirm.waitFor();
		expect(await confirm.innerText()).toContain('Delete "Harbor briefing" and all of its slides?');
		await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
		await confirm.waitFor({ state: "detached" });
		expect(deletes).toBe(0);
		const decksFocused = () => page.getByRole("button", { name: "Decks", exact: true }).evaluate((node) => document.activeElement === node);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Decks");
		expect(await decksFocused()).toBe(true);
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete deck" }).click();
		await confirm.waitFor();
		await page.keyboard.press("Escape");
		await confirm.waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Decks");
		expect(await decksFocused()).toBe(true);
		expect(deletes).toBe(0);
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete deck" }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete deck", exact: true }).click();
		await page.getByText("Could not delete deck. Try again.").waitFor();
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Overview");
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-a");
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete deck" }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete deck", exact: true }).click();
		await deleteStarted.promise;
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Other briefing", exact: true }).click();
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		const removedDeck = page.getByRole("menuitem", { name: "Harbor briefing", exact: true });
		await removedDeck.waitFor({ state: "visible" });
		allowDelete.resolve();
		await removedDeck.waitFor({ state: "detached" });
		expect(await page.getByRole("menuitem", { name: "Other briefing", exact: true }).isVisible()).toBe(true);
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-b");
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Other");
		expect(deletes).toBe(2);
	} finally {
		allowDelete.resolve();
		await browser.close();
		server.stop(true);
	}
});
