import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a failed old preview cannot evict a pending newer visit", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0].text();
	const first = Promise.withResolvers<void>();
	const second = Promise.withResolvers<void>();
	let reads = 0;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://dossier.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
			if (path === "/gotham/api/v1/dossiers/report") return route.fulfill({ json: { id: "report", title: "Report", updatedAt: "2026-01-01T00:00:00Z", objects: [], content: [{ type: "p", spans: [{ text: "Evidence", href: "http://dossier.test/workspace/dossier?dossier=target" }] }] } });
			if (path === "/gotham/api/v1/dossiers/target") {
				const read = ++reads;
				if (read === 1) {
					await first.promise;
					return route.fulfill({ status: 503, json: {} });
				}
				await second.promise;
				return route.fulfill({ json: { title: "Current target", content: [] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://dossier.test/workspace/dossier?dossier=report");
		const link = page.getByRole("link", { name: "Evidence", exact: true });
		const targetRead = () => page.waitForRequest((request) => request.url().endsWith("/dossiers/target"));
		const one = targetRead();
		await link.hover();
		await one;
		await page.getByRole("button", { name: "Bold", exact: true }).hover();
		const two = targetRead();
		await link.hover();
		await two;
		const rejected = page.waitForResponse((response) => response.url().endsWith("/dossiers/target") && response.status() === 503);
		first.resolve();
		await rejected;
		await page.waitForTimeout(100);
		await link.focus();
		await page.waitForTimeout(100);
		expect(reads).toBe(2);
		second.resolve();
		await page.waitForFunction(() => document.querySelector(".gx-ds-doc a")?.getAttribute("title") === "Current target");
		expect(await link.getAttribute("title")).toBe("Current target");
	} finally {
		first.resolve();
		second.resolve();
		await browser.close();
	}
}, 60_000);
