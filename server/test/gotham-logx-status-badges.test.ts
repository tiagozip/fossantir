import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("unknown shipment dates use a neutral badge instead of on-time success styling", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-status-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
		await page.route("http://logx.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/shipments/date-fixture") return route.fulfill({ json: { id: "date-fixture", title: "Date fixture", stages: { delivered: { stage: "Delivered", deliveredAt: "not-a-date" } } } });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s", city: "Lisbon" }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category: "Travel" }] : path.endsWith("/orders") ? [
				{ __primaryKey: "unknown", product_id: "p", quantity: 1, ordered_at: "not-a-date", status: "placed" },
				{ __primaryKey: "late", product_id: "p", quantity: 1, ordered_at: "2000-01-01", status: "placed" },
				{ __primaryKey: "on-time", product_id: "p", quantity: 1, ordered_at: "2099-01-01", status: "placed" },
				{ __primaryKey: "delivered", product_id: "p", quantity: 1, ordered_at: "2000-01-01", status: "placed" },
			] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		await page.locator(".gx-lx-card").first().waitFor();
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) {
			await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		}
		const unknown = page.locator(".gx-lx-flag", { hasText: /^Due unknown$/ });
		const late = page.locator(".gx-lx-flag", { hasText: /^Late$/ });
		const onTime = page.locator(".gx-lx-flag", { hasText: /^On time$/ });
		expect(await unknown.count()).toBe(1);
		expect(await late.count()).toBe(2);
		expect(await onTime.count()).toBe(1);
		expect(await unknown.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(211, 216, 222)");
		expect(await late.first().evaluate((element) => getComputedStyle(element).color)).toBe("rgb(253, 156, 159)");
		expect(await onTime.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(117, 205, 158)");
		expect(await unknown.evaluate((element) => element.classList.contains("gx-lx-unknown"))).toBe(true);
		await unknown.locator("..").click();
		expect(await page.locator(".gx-lx-detail dd").nth(4).innerText()).toBe("Unknown");
		await page.evaluate(() => {
			history.pushState({}, "", "/?plan=date-fixture");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		const delivered = page.locator('.gx-wb-col[aria-label="Delivered"] .gx-lx-card');
		await delivered.waitFor();
		const badge = delivered.locator(".gx-lx-flag");
		expect(await badge.innerText()).toBe("Due unknown");
		expect(await badge.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(211, 216, 222)");
		expect(await unknown.count()).toBe(2);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
});
