import { expect, test } from "bun:test";
import { chromium } from "playwright";
import type { DossierBlock } from "../lib/gotham-dossier";

test("heading typography does not count as an explicit Bold mark", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = `${(await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n")}
@font-face{font-family:source-sans-pro;src:url(/regular.woff2);font-weight:400}
@font-face{font-family:source-sans-pro;src:url(/semibold.woff2);font-weight:600}`;
	const endpoint = "/gotham/api/v1/dossiers/report";
	const plain: DossierBlock[] = [{ type: "h2", spans: [{ text: "Heading text" }] }];
	const marked: DossierBlock[] = [{ type: "h2", spans: [{ text: "Heading", bold: true }, { text: " text" }] }];
	let dossier = { id: "report", title: "Heading marks", content: plain };
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/regular.woff2") return new Response(Bun.file(`${root}/bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2`));
			if (path === "/semibold.woff2") return new Response(Bun.file(`${root}/bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2`));
			if (path === endpoint) {
				if (request.method === "PUT") dossier = { ...dossier, ...((await request.json()) as Partial<typeof dossier>) };
				return Response.json(dossier);
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh;padding-top:27px"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		const origin = `http://localhost:${server.port}`;
		const editor = page.getByLabel("Dossier text", { exact: true });
		const heading = editor.locator("h2");
		const explicitBold = heading.locator("b, strong");
		const toolbar = page.getByRole("toolbar", { name: "Formatting" });
		const bold = toolbar.getByRole("button", { name: "Bold", exact: true });
		const save = async (edit: () => Promise<void>, content: DossierBlock[]) => {
			const [response] = await Promise.all([
				page.waitForResponse((res) => res.url() === `${origin}${endpoint}` && res.request().method() === "PUT", { timeout: 5000 }),
				edit(),
			]);
			expect(response.ok()).toBe(true);
			expect(response.request().postDataJSON().content).toEqual(content);
		};

		await page.goto(`${origin}/workspace/dossier?dossier=report`);
		await heading.waitFor();
		expect(await heading.evaluate(async (el) => {
			const fonts = await Promise.all([400, 600].map((weight) => document.fonts.load(`${weight} 19px source-sans-pro`, el.textContent ?? "")));
			return [getComputedStyle(el).fontFamily.split(",")[0], ...fonts.map(([face]) => face?.status)];
		})).toEqual(["source-sans-pro", "loaded", "loaded"]);
		await editor.focus();
		await heading.evaluate((el) => {
			const text = el.firstChild;
			const selection = getSelection();
			if (!(text instanceof Text) || !selection) throw new Error("Missing heading text or editor selection");
			selection.setBaseAndExtent(text, 0, text, "Heading".length);
		});
		await toolbar.getByLabel("Text style").locator('option[value="h2"]:checked').waitFor({ state: "attached" });
		expect(await bold.getAttribute("aria-pressed")).toBe("false");
		expect(await explicitBold.count()).toBe(0);

		await save(() => bold.click(), marked);
		expect(await bold.getAttribute("aria-pressed")).toBe("true");
		expect(await explicitBold.textContent()).toBe("Heading");
		await save(() => bold.click(), plain);
		expect(await bold.getAttribute("aria-pressed")).toBe("false");
		expect(await explicitBold.count()).toBe(0);

		await save(() => toolbar.getByRole("button", { name: "Undo", exact: true }).click(), marked);
		expect(await explicitBold.textContent()).toBe("Heading");
		await save(() => toolbar.getByRole("button", { name: "Redo", exact: true }).click(), plain);
		expect(await explicitBold.count()).toBe(0);

		await page.keyboard.press("End");
		expect(await heading.evaluate((el) => {
			const selection = getSelection();
			return selection?.isCollapsed && el.contains(selection.anchorNode);
		})).toBe(true);
		await bold.click();
		expect(await bold.getAttribute("aria-pressed")).toBe("true");
		expect(await explicitBold.count()).toBe(0);
		await save(() => page.keyboard.type("!"), [{ type: "h2", spans: [{ text: "Heading text" }, { text: "!", bold: true }] }]);
		expect(await explicitBold.textContent()).toBe("!");

		await page.reload();
		expect(await heading.textContent()).toBe("Heading text!");
		expect(await explicitBold.textContent()).toBe("!");
	} finally {
		await browser?.close();
		await server.stop(true);
	}
});
