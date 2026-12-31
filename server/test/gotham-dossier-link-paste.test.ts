import { expect, test } from "bun:test";
import { chromium } from "playwright";
import type { DossierBlock } from "../lib/gotham-dossier";

const initial: DossierBlock[] = [{ type: "p", spans: [{ text: "Alpha beta" }] }];
const cases = [
	{ href: "ftp://example.com/record", safe: false },
	{ href: "https://example.com/record", safe: true },
];

test.each(cases)("native link paste preserves undo and redo for $href", async ({ href, safe }) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const dossier = { id: "report", title: "Link paste", content: initial };
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/dossiers/report") {
				if (request.method === "PUT") Object.assign(dossier, await request.json());
				return Response.json(dossier);
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
		await page.goto(`http://localhost:${server.port}/workspace/dossier?dossier=report`, { waitUntil: "domcontentloaded" });
		const editor = page.getByLabel("Dossier text");
		await editor.getByText("Alpha beta").waitFor();
		await editor.evaluate(async (root, href) => {
			const html = `<a href="${href}">label</a>`;
			await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }) })]);
			root.focus();
			const text = root.querySelector("p")?.firstChild;
			if (!text) throw new Error("Missing initial editor text");
			getSelection()?.setBaseAndExtent(text, 6, text, 10);
		}, href);
		const pressAndSave = (key: string) => Promise.all([
			page.waitForResponse((response) => response.url().endsWith("/dossiers/report") && response.request().method() === "PUT" && response.ok()),
			page.keyboard.press(key),
		]);
		const pasted: DossierBlock[] = [{ type: "p", spans: safe ? [{ text: "Alpha " }, { text: "label", href }] : [{ text: "Alpha label" }] }];
		const expectPasted = async () => {
			expect((await editor.textContent())?.replaceAll("\u00a0", " ")).toBe("Alpha label");
			expect(await editor.locator("a[href]").count()).toBe(safe ? 1 : 0);
			if (safe) {
				const anchor = editor.locator("a[href]");
				expect(await anchor.getAttribute("href")).toBe(href);
				expect(await anchor.getAttribute("target")).toBe("_blank");
				expect(await anchor.getAttribute("rel")).toBe("noopener noreferrer");
			}
			expect(dossier.content.map((block) => ({ ...block, spans: block.spans.map((span) => "text" in span ? { ...span, text: span.text.replaceAll("\u00a0", " ") } : span) }))).toEqual(pasted);
		};
		await pressAndSave("Control+v");
		await expectPasted();
		await pressAndSave("Control+z");
		expect(await editor.textContent()).toBe("Alpha beta");
		expect(dossier.content).toEqual(initial);
		expect(await page.evaluate(() => getSelection()?.toString())).toBe("beta");
		await pressAndSave("Control+Shift+z");
		await expectPasted();
	} finally {
		await browser?.close();
		await server.stop(true);
	}
});
