import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([1165, 320])("add link uses a popover that keeps the selection and rejects bad addresses at %d px", async (width) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const dossier = { id: "report", title: "Link check", content: [{ type: "p", spans: [{ text: "About the evidence" }] }] };
	const saves: unknown[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers/report") {
				if (request.method === "PUT") saves.push(await request.json());
				return Response.json(dossier);
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh;padding-top:27px"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		let nativeDialogs = 0;
		page.on("dialog", (dialog) => {
			nativeDialogs++;
			void dialog.dismiss();
		});
		await page.goto(`http://localhost:${server.port}/workspace/dossier?dossier=report`);
		const paragraph = page.getByLabel("Dossier text").locator("p");
		await paragraph.waitFor();
		const select = () =>
			paragraph.evaluate((p) => {
				const text = p.firstChild as Text;
				const range = document.createRange();
				range.setStart(text, 6);
				range.setEnd(text, 9);
				const selection = getSelection();
				selection?.removeAllRanges();
				selection?.addRange(range);
			});
		const add = page.getByRole("button", { name: "Add link" });
		const url = page.getByRole("textbox", { name: "Link URL" });

		await page.evaluate(() => document.querySelector<HTMLElement>('[aria-label="Dossier text"]')?.focus());
		await select();
		await add.click();
		await url.waitFor();
		expect(await url.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await add.getAttribute("aria-expanded")).toBe("true");

		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			expect(await url.evaluate((el, options) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options })), options)).toBe(true);
			expect(await add.getAttribute("aria-expanded")).toBe("true");
			expect(await url.evaluate((el, options) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options })), options)).toBe(false);
		}
		await url.press("Escape");
		await url.waitFor({ state: "hidden" });
		expect(await add.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await paragraph.locator("a").count()).toBe(0);
		for (const [key, label] of [["Tab", "Insert"], ["Shift+Tab", "Numbered list"]]) {
			await select();
			await add.click();
			await url.waitFor();
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim())).toBe(label);
			await url.waitFor({ state: "hidden" });
		}

		await select();
		await add.click();
		await url.waitFor();
		await page.keyboard.down("Space");
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		expect(await add.getAttribute("aria-expanded")).toBe("false");
		await url.waitFor({ state: "hidden" });
		await page.keyboard.press("Space");
		await url.waitFor();
		await url.fill("https://example.com/");
		const session = await page.context().newCDPSession(page);
		await session.send("Input.imeSetComposition", { text: "evidence", selectionStart: 8, selectionEnd: 8 });
		await page.keyboard.press("Enter");
		expect(await add.getAttribute("aria-expanded")).toBe("true");
		expect(await paragraph.locator("a").count()).toBe(0);
		expect(await url.inputValue()).toBe("https://example.com/evidence");
		await session.send("Input.insertText", { text: "evidence" });
		await url.fill("javascript:alert(1)");
		await url.press("Enter");
		const alert = page.getByRole("alert").filter({ hasText: "Enter a web address" });
		await alert.waitFor();
		expect(await url.getAttribute("aria-invalid")).toBe("true");
		expect(await paragraph.locator("a").count()).toBe(0);
		await url.fill("https://example.com/evidence");
		expect(await alert.count()).toBe(0);
		await url.press("Enter");
		await url.waitFor({ state: "hidden" });

		const link = paragraph.locator('a[href="https://example.com/evidence"]');
		await link.waitFor();
		expect(await link.textContent()).toBe("the");
		expect(await link.getAttribute("target")).toBe("_blank");
		expect(await link.getAttribute("rel")).toBe("noopener noreferrer");
		expect(await paragraph.textContent()).toBe("About the evidence");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Dossier text");
		expect(nativeDialogs).toBe(0);
		await page.emulateMedia({ forcedColors: "active" });
		await paragraph.evaluate((p) => {
			const range = document.createRange();
			range.setStart(p.firstChild as Text, 0);
			range.setEnd(p.firstChild as Text, 5);
			const selection = getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
		});
		await add.click();
		await url.waitFor();
		expect(await url.evaluate((el) => [getComputedStyle(el).borderTopStyle, getComputedStyle(el).outlineStyle])).toEqual(["solid", "solid"]);
		await url.fill("ftp://example.com");
		await url.press("Enter");
		await alert.waitFor();
		expect(await url.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("2px");
	} finally {
		await browser?.close();
		await server.stop(true);
	}
}, 300000);
