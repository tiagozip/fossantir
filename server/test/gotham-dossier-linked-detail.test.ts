import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("linked object details remain inside their row with long type names", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const typeName = `Intelligence ${"Assessment ".repeat(30)}Entity`;
	const label = `Target_${"Identifier".repeat(40)}`;
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers/report") return Response.json({ id: "report", title: "Report", objects: ["thing/first"], content: [{ type: "p", spans: [{ object: "thing/first", label: "First" }] }] });
			if (path.includes("/objects/thing/")) return Response.json({ __apiName: "thing", __primaryKey: "first", name: label });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "thing", displayName: typeName, titleProperty: "name", primaryKey: "id", properties: {} }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const width of [1165, 320, 240]) {
			await page.setViewportSize({ width, height: 701 });
			await page.goto(`${server.url}workspace/dossier?dossier=report`);
			await page.getByRole("button", { name: "Linked objects 1" }).click();
			const aside = page.getByRole("complementary", { name: "Linked objects" });
			await aside.locator(".gx-ds-obj-sub").filter({ hasText: typeName }).waitFor();
			const bounds = await aside.locator(".gx-ds-obj").evaluate((row) => {
				const open = row.querySelector<HTMLElement>(".gx-ds-obj-open")!;
				const sub = row.querySelector<HTMLElement>(".gx-ds-obj-sub")!;
				const unlink = row.querySelector<HTMLElement>('[aria-label="Unlink object"]')!;
				const text = row.querySelector<HTMLElement>(".gx-oe-ellipsis")!;
				const icon = row.querySelector<HTMLElement>(".gx-ov-square")!;
				const objectText = row.querySelector<HTMLElement>(".gx-ds-obj-text")!;
				const type = row.querySelector<HTMLElement>(".gx-ds-obj-type")!;
				const marker = row.querySelector<HTMLElement>(".gx-ds-mentioned")!;
				return { client: row.clientWidth, scroll: row.scrollWidth, openRight: open.getBoundingClientRect().right, unlinkLeft: unlink.getBoundingClientRect().left, subRight: sub.getBoundingClientRect().right, subText: sub.textContent, label: text.textContent, overflow: getComputedStyle(type).textOverflow, height: row.getBoundingClientRect().height, iconGap: objectText.getBoundingClientRect().left - icon.getBoundingClientRect().right, markerLeft: marker.getBoundingClientRect().left, markerRight: marker.getBoundingClientRect().right, markerText: marker.textContent, typeRight: type.getBoundingClientRect().right };
			});
			expect(bounds.scroll).toBe(bounds.client);
			expect(bounds.openRight).toBeLessThanOrEqual(bounds.unlinkLeft);
			expect(bounds.subRight).toBeLessThanOrEqual(bounds.unlinkLeft);
			expect(bounds.subText).toContain(typeName);
			expect(bounds.label).toBe(label);
			expect(bounds.overflow).toBe("ellipsis");
			expect(bounds.height).toBe(40);
			expect(bounds.iconGap).toBe(10);
			expect(bounds.markerText).toBe("• mentioned");
			expect(bounds.typeRight).toBeLessThanOrEqual(bounds.markerLeft);
			expect(bounds.markerRight).toBeLessThanOrEqual(bounds.unlinkLeft);
			const open = aside.locator(".gx-ds-obj-open");
			const unlink = aside.getByRole("button", { name: "Unlink object", exact: true });
			await unlink.focus();
			await page.keyboard.press("Shift+Tab");
			expect(await open.evaluate((button) => button.matches(":focus-visible") && getComputedStyle(button).outlineColor)).toBe("rgb(45, 114, 210)");
			await page.keyboard.press("Tab");
			expect(await unlink.evaluate((button) => button.matches(":focus-visible") && getComputedStyle(button).outlineColor)).toBe("rgb(45, 114, 210)");
			await unlink.click();
			await aside.locator(".gx-ds-obj").waitFor({ state: "hidden" });
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
