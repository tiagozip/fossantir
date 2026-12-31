import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keeps load failure recovery controls reachable in short Dossier frames", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(path).text()))).join("\n");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/dossiers/missing" || path.endsWith("/objects/thing/missing")) return Response.json({}, { status: 503 });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-shell"><header class="gx-bar gx-bar-dossier"></header><main class="gx-main" id="root"></main></div><script type="module" src="/app.js"></script></body></html>`, { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 100 } });
		for (const [query, label] of [["dossier=missing", "Could not load dossier"], ["object=thing/missing", "Could not load object"]]) {
			await page.goto(`${server.url}workspace/dossier?${query}`);
			await page.getByText(label, { exact: true }).waitFor();
			const pane = page.locator(".gx-main > .gx-ov-empty");
			const leading = await pane.evaluate((el) => {
				el.scrollTop = 0;
				const icon = el.querySelector(".bp6-non-ideal-state-visual");
				if (!icon) throw new Error("Missing failure icon");
				return { top: el.getBoundingClientRect().top, iconTop: icon.getBoundingClientRect().top };
			});
			expect(leading.iconTop).toBeGreaterThanOrEqual(leading.top);
			const retry = page.getByRole("button", { name: "Retry", exact: true });
			await retry.focus();
			const bounds = await retry.boundingBox();
			if (!bounds) throw new Error("Missing retry button");
			expect(await pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
			expect(bounds.y).toBeGreaterThanOrEqual(32);
			expect(bounds.y + bounds.height).toBeLessThanOrEqual(100);
			expect(await retry.evaluate((el) => document.activeElement === el)).toBe(true);
			await page.getByRole("button", { name: "All dossiers", exact: true }).click();
			await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
