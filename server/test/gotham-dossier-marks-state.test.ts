import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("formatting buttons track the current editor selection", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const dossier = { id: "report", title: "Formatting check", content: [{ type: "p", spans: [{ text: "Plain " }, { text: "Bold", bold: true }] }] };
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/dossiers/report") return Response.json(dossier);
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/dossier?dossier=report`);
		const editor = page.getByLabel("Dossier text");
		const bold = page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Bold" });
		await editor.locator("b").click();
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[aria-label="Bold"]')?.getAttribute("aria-pressed") === "true");
		expect(await bold.getAttribute("aria-pressed")).toBe("true");
		expect(await bold.evaluate((el) => el.classList.contains("gx-on"))).toBe(true);
		await editor.locator("p").click({ position: { x: 2, y: 8 } });
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[aria-label="Bold"]')?.getAttribute("aria-pressed") === "false");
		expect(await bold.getAttribute("aria-pressed")).toBe("false");
		await bold.click();
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[aria-label="Bold"]')?.getAttribute("aria-pressed") === "true");
		expect(await bold.getAttribute("aria-pressed")).toBe("true");
		await bold.click();
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[aria-label="Bold"]')?.getAttribute("aria-pressed") === "false");
	} finally {
		await browser?.close();
		await server.stop(true);
	}
});
