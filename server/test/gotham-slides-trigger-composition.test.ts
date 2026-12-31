import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("related picker trigger leaves composing activation keys to the input method", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-related.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs[0].text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/compass/api/search") return Response.json([]);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}`);
		const trigger = page.getByRole("button", { name: "Add related map", exact: true });
		await trigger.focus();
		for (const key of ["Enter", " "]) {
			for (const composing of [[true, true], [true, false]]) {
				await trigger.evaluate((button, { value, sequence }) => {
					button.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, isComposing: sequence[0] }));
					button.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true, isComposing: sequence[1] }));
				}, { value: key, sequence: composing });
				expect(await trigger.getAttribute("aria-expanded")).toBe("false");
				expect(await page.getByRole("combobox").count()).toBe(0);
			}
		}
		for (const key of ["Enter", " "]) {
			await trigger.evaluate((button, value) => {
				button.dispatchEvent(new KeyboardEvent("keydown", { key: value, keyCode: 229, bubbles: true, cancelable: true }));
				button.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true }));
			}, key);
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		}
		await trigger.press("Enter");
		await page.getByRole("combobox", { name: "Search related maps" }).waitFor();
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		await page.keyboard.press("Escape");
		await page.getByRole("combobox").waitFor({ state: "detached" });
		await trigger.press("Space");
		await page.getByRole("combobox", { name: "Search related maps" }).waitFor();
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		for (const key of ["Space", "Enter"]) {
			await page.getByRole("combobox").focus();
			await page.keyboard.down(key);
			await page.keyboard.press("Escape");
			await page.keyboard.down(key);
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await page.keyboard.up(key);
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await trigger.press(key);
			await page.getByRole("combobox", { name: "Search related maps" }).waitFor();
			expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});

test("editor menu triggers ignore composing keys and retain ordinary keyboard opening", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "one", kind: "text", title: "Overview", body: "Notes" }] };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		for (const name of ["Decks", "Export", "Add object slide"]) {
			const trigger = page.getByRole("button", { name, exact: true });
			await trigger.focus();
			for (const key of ["Enter", " "]) {
				await trigger.evaluate((button, value) => {
					button.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, isComposing: true }));
					button.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true }));
				}, key);
				expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			}
			for (const key of ["Enter", "Space"]) {
				await trigger.press(key);
				await page.waitForFunction(() => Boolean(document.querySelector('button[aria-expanded="true"]')));
				expect(await trigger.getAttribute("aria-expanded")).toBe("true");
				await page.keyboard.press("Escape");
				await page.waitForFunction(() => !document.querySelector('button[aria-expanded="true"]'));
			}
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
