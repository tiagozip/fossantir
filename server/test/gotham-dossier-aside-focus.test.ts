import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([{ width: 1165, last: false }, { width: 320, last: true }])("unlinking keeps focus inside the linked objects aside: %j", async ({ width, last }) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const dossier = { id: "report", title: "Report", objects: ["thing/first", "thing/second"], content: [{ type: "p", spans: [{ text: "Report body" }] }] };
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers/report") return Response.json(dossier);
			if (path.includes("/objects/thing/")) return Response.json({ __apiName: "thing", __primaryKey: path.split("/").pop() });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		await page.route("**/api/v2/ontologies/fossantir/objectTypes?*", (route) => route.fulfill({ json: { data: [{ apiName: "thing", displayName: "Thing", primaryKey: "id", properties: {} }] } }));
		await page.route("**/api/v2/ontologies/fossantir/objects/thing?pageSize=*", (route) => route.fulfill({ json: { data: [{ __apiName: "thing", __primaryKey: "third", name: "Search result" }] } }));
		await page.goto(`http://localhost:${server.port}/workspace/dossier?dossier=report`);
		const trigger = page.getByRole("button", { name: "Linked objects 2" });
		await trigger.click();
		const aside = page.getByRole("complementary", { name: "Linked objects" });
		const search = aside.getByRole("combobox", { name: "Link an object" });
		await search.fill("Search result");
		await page.getByRole("option", { name: /Search result/ }).waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("option", { name: /Search result/ }).waitFor({ state: "hidden" });
		expect(await aside.count()).toBe(1);
		const firstUnlink = aside.getByRole("button", { name: "Unlink object", exact: true }).first();
		await firstUnlink.focus();
		await firstUnlink.evaluate((element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true })));
		expect(await aside.count()).toBe(1);
		await page.keyboard.press("Escape");
		expect(await aside.count()).toBe(0);
		expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		for (const key of ["Tab", "Shift+Tab"]) {
			await trigger.press("Enter");
			await aside.waitFor();
			await aside.getByRole("button", { name: "Unlink object", exact: true }).first().focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			expect(await aside.count()).toBe(0);
			const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
			expect(focused).not.toBe("Unlink object");
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(false);
		}
		await trigger.press("Enter");
		await aside.waitFor();
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		expect(await trigger.getAttribute("aria-controls")).toBe(await aside.getAttribute("id"));
		const unlink = aside.getByRole("button", { name: "Unlink object", exact: true });
		await (last ? unlink.last() : unlink.first()).focus();
		await page.keyboard.press("Enter");
		await unlink.waitFor();
		expect(await unlink.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await unlink.waitFor({ state: "hidden" });
		expect(await aside.getByPlaceholder("Link an object").evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		await browser?.close();
		await server.stop(true);
	}
});
