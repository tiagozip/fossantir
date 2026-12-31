import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a report row supplies the nested report link during a native drag", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const report = { id: "child", title: "Report to cite", updatedAt: "2026-01-01T00:00:00Z", content: [], objects: [] };
	const host = { ...report, id: "host", title: "Main report", content: [{ type: "p", spans: [{ text: "Notes" }] }] };
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("http://dossier.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<iframe src="/workspace/dossier" style="width:45%;height:680px"></iframe><iframe src="/workspace/dossier?dossier=host" style="width:50%;height:680px"></iframe>' });
			if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: await build.outputs[0].text() });
			if (path === "/gotham/api/v1/dossiers") return route.fulfill({ json: { data: [report, host] } });
			if (path === "/gotham/api/v1/dossiers/child") return route.fulfill({ json: report });
			if (path === "/gotham/api/v1/dossiers/host") return route.fulfill({ json: host });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://dossier.test/");
		const home = page.frameLocator("iframe").first();
		const editor = page.frameLocator("iframe").last().getByLabel("Dossier text");
		const row = home.getByRole("button", { name: /^Report to cite/ });
		await row.dragTo(editor);
		const link = editor.getByRole("link", { name: "Report to cite" });
		await link.waitFor();
		expect(await link.getAttribute("href")).toBe("http://dossier.test/workspace/dossier?dossier=child");
		expect(await home.getByRole("heading", { name: "Dossiers", exact: true }).isVisible()).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

for (const readOnly of [false, true]) {
	test(`dropping a URI in a ${readOnly ? "read-only" : "writable"} report never invokes browser navigation`, async () => {
		const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
		const report = { id: "host", title: "Main report", updatedAt: "2026-01-01T00:00:00Z", content: [{ type: "p", spans: [{ text: "Notes" }] }], objects: [] };
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			const writes: { content: { spans: { text: string; href?: string }[] }[] }[] = [];
			await page.route("http://dossier.test/**", async (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: `<div id="root"${readOnly ? ' data-public-token="example"' : ""}></div><script type="module" src="/app.js"></script>` });
				if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: await build.outputs[0].text() });
				if (path === "/gotham/api/v1/dossiers/host") {
					if (route.request().method() === "PUT") writes.push(route.request().postDataJSON());
					return route.fulfill({ json: { ...report, ...writes.at(-1) } });
				}
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://dossier.test/workspace/dossier?dossier=host", { waitUntil: "domcontentloaded", timeout: 90_000 });
			const editor = page.getByLabel("Dossier text");
			await editor.getByText("Notes").waitFor({ timeout: 90_000 });
			const drop = (href: string) => editor.evaluate((root, href) => {
				const text = root.firstElementChild;
				if (!text) throw new Error("Missing paragraph");
				const { left, top } = text.getBoundingClientRect();
				const dataTransfer = new DataTransfer();
				dataTransfer.setData("text/uri-list", `# Source\r\n${href}`);
				return !root.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true, clientX: left + 2, clientY: top + 3 }));
			}, href);
			const href = "https://example.com/workspace/gaia?map=survey";
			expect(await drop(href)).toBe(true);
			expect(await drop("mailto:survey@example.com")).toBe(true);
			expect(await drop("http://dossier.test/workspace/dossier?dossier=host")).toBe(true);
			if (readOnly) {
				expect(await editor.innerText()).toBe("Notes");
				expect(writes).toHaveLength(0);
				return;
			}
			const link = editor.getByRole("link");
			expect(await link.getAttribute("href")).toBe(href);
			expect(await link.getAttribute("target")).toBe("_blank");
			expect(await link.innerText()).toBe(href);
			await page.getByText("Saved", { exact: true }).waitFor();
			expect(writes.at(-1)?.content[0].spans).toContainEqual({ text: href, href });
			await page.reload({ waitUntil: "domcontentloaded" });
			expect(await link.getAttribute("href")).toBe(href);
			await page.context().route(href, (route) => route.fulfill({ contentType: "text/plain", body: "Survey source" }));
			await editor.focus();
			await page.keyboard.press("Tab");
			expect(await link.evaluate((node) => document.activeElement === node)).toBe(true);
			const opened = page.waitForEvent("popup");
			await page.keyboard.press("Enter");
			const source = await opened;
			await source.waitForLoadState("domcontentloaded");
			expect(source.url()).toBe(href);
			expect(await editor.getByText("Notes", { exact: false }).isVisible()).toBe(true);
			const home = "http://dossier.test/workspace/dossier";
			expect(await drop(home)).toBe(true);
			await editor.getByRole("link", { name: home }).waitFor();
			await page.getByText("Saved", { exact: true }).waitFor();
			expect(writes.at(-1)?.content[0].spans).toContainEqual({ text: home, href: home });
		} finally {
			await browser.close();
		}
	}, 180_000);
}
