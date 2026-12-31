import { expect, test } from "bun:test";
import { chromium, type Locator } from "playwright";

const composingPress = (button: Locator, key: string, composingRelease: boolean) => button.evaluate((node, input) => {
	node.dispatchEvent(new KeyboardEvent("keydown", { key: input.key, bubbles: true, cancelable: true, isComposing: true }));
	node.dispatchEvent(new KeyboardEvent("keyup", { key: input.key, bubbles: true, cancelable: true, isComposing: input.composingRelease }));
}, { key, composingRelease });

test("template commands leave drafts and answers unchanged during composing activation", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-template-keys", title: "Community briefing", slides: [{ id: "one", kind: "text", title: "Overview", body: "Notes" }] };
	const writes: unknown[] = [];
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === `/gotham/api/v1/decks/${deck.id}`) {
			if (request.method === "PUT") {
				const body = await request.json();
				writes.push(body);
				Object.assign(deck, body);
			}
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=${deck.id}`);
		await page.locator("#gx-sl-f-title").waitFor();
		await page.getByText("Use a template", { exact: true }).click();
		const starter = page.getByRole("button", { name: "Use community briefing", exact: true });
		const apply = page.getByRole("button", { name: "Apply template definition", exact: true });
		const draft = page.getByLabel("Template JSON");
		await draft.fill("unfinished definition");
		await starter.focus();
		for (const key of ["Enter", " "]) {
			for (const release of [true, false]) {
				await composingPress(starter, key, release);
				expect(await page.getByLabel(/Summary/).count()).toBe(0);
				expect(await draft.inputValue()).toBe("unfinished definition");
			}
		}
		expect(writes).toEqual([]);
		await starter.press("Enter");
		await page.getByLabel(/Summary/).fill("Keep these answers");
		await draft.fill("unfinished definition");
		await apply.focus();
		for (const key of ["Enter", " "]) {
			for (const release of [true, false]) {
				await composingPress(apply, key, release);
				expect(await page.locator(".gx-sl-conditional-editor [role=alert]").count()).toBe(0);
				expect(await page.getByLabel(/Summary/).inputValue()).toBe("Keep these answers");
				expect(await draft.inputValue()).toBe("unfinished definition");
			}
		}
		await apply.press("Space");
		await page.locator(".gx-sl-conditional-editor [role=alert]").waitFor();
		expect(await draft.getAttribute("aria-invalid")).toBe("true");
		expect(await draft.evaluate((node) => {
			const description = document.getElementById(node.getAttribute("aria-describedby") ?? "");
			return description?.getAttribute("role") === "alert" && Boolean(description.textContent);
		})).toBe(true);
		expect(await page.getByLabel(/Summary/).inputValue()).toBe("Keep these answers");
		const summary = page.locator(".gx-sl-conditional-editor summary");
		await summary.click();
		await page.waitForFunction(() => !(document.querySelector(".gx-sl-conditional-editor details") as HTMLDetailsElement)?.open);
		await summary.click();
		expect(await draft.inputValue()).toBe("unfinished definition");
		expect(await page.locator(".gx-sl-conditional-editor [role=alert]").count()).toBe(1);
		expect(await page.getByLabel(/Summary/).inputValue()).toBe("Keep these answers");
		await starter.press("Space");
		expect(await draft.getAttribute("aria-invalid")).toBeNull();
		expect(await draft.getAttribute("aria-describedby")).toBeNull();
		expect(await page.getByLabel(/Summary/).inputValue()).toBe("");
		expect(await page.locator(".gx-sl-conditional-editor [role=alert]").count()).toBe(0);
		const remove = page.getByRole("button", { name: "Remove template", exact: true });
		await remove.focus();
		for (const key of ["Enter", " "]) {
			await remove.evaluate((node, value) => {
				node.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
				node.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, isComposing: true }));
				node.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true }));
			}, key);
			expect(await page.getByLabel(/Summary/).count()).toBe(1);
		}
		await remove.evaluate((node) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
			node.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true, cancelable: true }));
		});
		expect(await page.getByLabel(/Summary/).count()).toBe(1);
		await remove.press("Enter");
		expect(await page.getByLabel(/Summary/).count()).toBe(0);
		await apply.press("Enter");
		await page.getByLabel(/Summary/).waitFor();
		expect(await page.getByLabel(/Summary/).inputValue()).toBe("");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
