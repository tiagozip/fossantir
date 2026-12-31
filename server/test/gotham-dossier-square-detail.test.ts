import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("dossier profile tile icons remain visible in forced colors", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const css = (await Promise.all(["gotham.css", "dossier.css"].map((name) => Bun.file(`${import.meta.dir}/../../web/gotham/${name}`).text()))).join("\n");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/api/v2/ontologies/fossantir/objects/inv_people/P1") return Response.json({ __apiName: "inv_people", __primaryKey: "P1", name: "River survey contact" });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "inv_people", displayName: "Person", titleProperty: "name", primaryKey: "id", properties: {} }] });
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: [{ id: "survey", title: "River survey", objects: ["inv_people/P1"], updatedAt: "2026-11-01T00:00:00Z" }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	try {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.goto(`${server.url}workspace/dossier?object=inv_people/P1`);
			const tile = page.locator('.gx-ov-square[style*="background"]').first();
			const ink = () => tile.locator("path").first().evaluate((path) => {
				const square = path.closest(".gx-ov-square");
				if (!square) throw new Error("Missing icon tile");
				const style = getComputedStyle(square);
				return { icon: getComputedStyle(path).fill, text: style.color, background: style.backgroundColor };
			});
			const normal = await ink();
			expect(normal.icon).toBe("rgb(255, 255, 255)");
			for (const colorScheme of ["light", "dark"] as const) {
				await page.emulateMedia({ colorScheme, forcedColors: "active" });
				const { icon, text, background } = await ink();
				expect(icon).toBe(text);
				expect(icon).not.toBe(background);
			}
			await page.emulateMedia({ forcedColors: "none" });
			expect(await ink()).toEqual(normal);
			for (const [query, selector] of [["?object=inv_people/P1", ".gx-ov-notes .gx-ov-row"], ["", ".gx-ds-home-open"]]) {
				await page.goto(`${server.url}workspace/dossier${query}`);
				const icon = page.locator(`${selector} .gx-icon path`).first();
				const paint = () => icon.evaluate((path) => {
					const style = getComputedStyle(path);
					return { fill: style.fill, color: style.color };
				});
				expect((await paint()).fill).toBe("rgb(138, 187, 255)");
				for (const colorScheme of ["light", "dark"] as const) {
					await page.emulateMedia({ colorScheme, forcedColors: "active" });
					const { fill, color } = await paint();
					expect(fill).toBe(color);
					expect(fill).not.toBe("rgb(138, 187, 255)");
				}
				await page.emulateMedia({ forcedColors: "none" });
				expect((await paint()).fill).toBe("rgb(138, 187, 255)");
			}
		} finally {
			await browser.close();
		}
	} finally {
		await server.stop(true);
	}
});
