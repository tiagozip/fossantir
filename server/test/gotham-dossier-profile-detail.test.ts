import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("object profile property rows keep values readable beside long and unbroken labels", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") {
				return Response.json({
					data: [
						{
							apiName: "inv_people",
							displayName: "Person",
							pluralDisplayName: "People",
							primaryKey: "id",
							titleProperty: "name",
							properties: {
								name: { dataType: { type: "string" }, displayName: "Full name" },
								primary_office: { dataType: { type: "string" }, displayName: "Primary regional coordination office" },
								external_correlation_identifier_key: { dataType: { type: "string" }, displayName: "ExternalCorrelationIdentifierReferenceKey" },
							},
						},
						{
							apiName: "inv_org",
							displayName: "Regional Coordination Directorate Office",
							pluralDisplayName: "Offices",
							primaryKey: "id",
							titleProperty: "name",
							properties: { name: { dataType: { type: "string" }, displayName: "Name" } },
						},
					],
				});
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes/inv_people/outgoingLinkTypes") {
				return Response.json({ data: [{ apiName: "offices", displayName: "Offices", objectTypeApiName: "inv_org" }] });
			}
			if (path.includes("/links/offices")) {
				return Response.json({ data: [{ __apiName: "inv_org", __primaryKey: "O1", name: "Brussels Operations Center" }] });
			}
			if (path === "/api/v2/ontologies/fossantir/objects/inv_people/P1") {
				return Response.json({
					__apiName: "inv_people",
					__primaryKey: "P1",
					name: "Elena Vance",
					primary_office: "Brussels North Sector",
					external_correlation_identifier_key: "REF-2026-8841",
				});
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div class="gx-shell"><header class="gx-bar gx-bar-dossier"></header><main id="root" style="flex:1;min-height:0"></main></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const width of [1165, 320, 240]) {
			await page.setViewportSize({ width, height: 701 });
			await page.goto(`${server.url}workspace/dossier?object=inv_people/P1`);
			await page.locator(".gx-ov-kv-row").nth(2).waitFor();
			const metrics = await page.evaluate(() => {
				const card = document.querySelector<HTMLElement>(".gx-ov-props");
				if (!card) throw new Error("Missing properties card");
				const cardRect = card.getBoundingClientRect();
				const rows = [...card.querySelectorAll<HTMLElement>(".gx-ov-kv-row")].map((row) => {
					const key = row.querySelector<HTMLElement>(".gx-ov-k");
					const value = row.querySelector<HTMLElement>(".gx-ov-v");
					if (!key || !value) throw new Error("Missing property cells");
					const keyRect = key.getBoundingClientRect();
					const valueRect = value.getBoundingClientRect();
					return {
						keyRight: keyRect.right,
						valueLeft: valueRect.left,
						valueRight: valueRect.right,
						valueWidth: valueRect.width,
						keyText: key.textContent,
						valueText: value.textContent,
					};
				});
				return { client: card.clientWidth, scroll: card.scrollWidth, cardRight: cardRect.right, rows };
			});
			expect(metrics.scroll).toBe(metrics.client);
			expect(metrics.rows).toHaveLength(3);
			for (const row of metrics.rows) {
				expect(row.keyRight).toBeLessThanOrEqual(row.valueLeft);
				expect(row.valueRight).toBeLessThanOrEqual(metrics.cardRight);
				expect(row.valueWidth).toBeGreaterThanOrEqual(48);
			}
			await page.getByRole("tab", { name: /Offices/ }).click();
			const relRow = page.locator(".gx-ov-row");
			await relRow.waitFor();
			const linkMetrics = await relRow.evaluate((row) => {
				const title = row.querySelector<HTMLElement>(".gx-oe-ellipsis");
				const meta = row.querySelector<HTMLElement>(".gx-ov-row-meta");
				if (!title || !meta) throw new Error("Missing link row cells");
				const rowRect = row.getBoundingClientRect();
				const titleRect = title.getBoundingClientRect();
				const metaRect = meta.getBoundingClientRect();
				return {
					client: row.clientWidth,
					scroll: row.scrollWidth,
					rowRight: rowRect.right,
					titleWidth: titleRect.width,
					titleRight: titleRect.right,
					metaLeft: metaRect.left,
					metaRight: metaRect.right,
				};
			});
			expect(linkMetrics.scroll).toBe(linkMetrics.client);
			expect(linkMetrics.titleWidth).toBeGreaterThanOrEqual(48);
			expect(linkMetrics.titleRight).toBeLessThanOrEqual(linkMetrics.metaLeft);
			expect(linkMetrics.metaRight).toBeLessThanOrEqual(linkMetrics.rowRight);
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
