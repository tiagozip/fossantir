import { expect, test } from "bun:test";
import { chromium } from "playwright";

for (const width of [1165, 320]) {
	test(`Activity retry preserves focus and ignores dismissed reads at ${width}px`, async () => {
		const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
		const root = `${import.meta.dir}/../..`;
		const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
		let reads = 0;
		let release: ((response: Response) => void) | undefined;
		const empty = { threads: [], events: [] };
		const server = Bun.serve({
			port: 0,
			idleTimeout: 120,
			async fetch(request) {
				const url = new URL(request.url);
				if (url.pathname === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
				if (url.pathname === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
				if (url.pathname.endsWith("/report/activity")) {
					reads++;
					if (reads === 1) return Response.json({}, { status: 500 });
					if (reads === 2 || reads === 3) return new Promise<Response>((resolve) => { release = resolve; });
					return Response.json(empty);
				}
				if (url.pathname === "/gotham/api/v1/dossiers/report") return Response.json({ id: "report", title: "Report", objects: [], content: [{ type: "h1", spans: [{ text: "Summary" }] }] });
				if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/gotham/api/")) return Response.json({ data: [] });
				return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
			},
		});
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage({ viewport: { width, height: 701 } });
			await page.goto(`${server.url}workspace/dossier?dossier=report`);
			const trigger = page.getByRole("button", { name: "Activity", exact: true });
			await trigger.click();
			const panel = page.getByRole("complementary", { name: "Activity" });
			await panel.getByRole("alert").waitFor();
			expect(await panel.getByText("No comments yet.").count()).toBe(0);
			const retry = panel.getByRole("button", { name: "Retry", exact: true });
			await retry.focus();
			await page.keyboard.press("Enter");
			await panel.getByRole("status").filter({ hasText: "Loading activity" }).waitFor();
			await page.waitForFunction(() => document.activeElement?.textContent === "Activity");
			expect(await panel.getByRole("alert").count()).toBe(0);
			expect(await retry.count()).toBe(0);
			const comment = panel.getByRole("textbox", { name: "Add a comment" });
			await comment.fill("Keep this draft until activity loads.");
			expect(await panel.getByRole("button", { name: "Comment", exact: true }).isDisabled()).toBe(true);
			await panel.locator("form.gx-ds-activity-compose").evaluate((element) => (element as HTMLFormElement).requestSubmit());
			expect(reads).toBe(2);
			await panel.locator(".gx-ds-activity-head strong").focus();
			await page.waitForFunction(() => document.querySelector(".gx-ds-activity-loading") !== null);
			while (!release) await Bun.sleep(10);
			release(Response.json(empty));
			release = undefined;
			await panel.getByText("No comments yet.").waitFor();
			expect(reads).toBe(2);
			expect(await comment.inputValue()).toBe("Keep this draft until activity loads.");
			expect(await panel.getByRole("button", { name: "Comment", exact: true }).isDisabled()).toBe(false);
			expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Activity");
			await page.keyboard.press("Escape");
			await panel.waitFor({ state: "hidden" });
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
			await trigger.click();
			await panel.getByRole("status").filter({ hasText: "Loading activity" }).waitFor();
			while (!release) await Bun.sleep(10);
			const abandoned = release;
			release = undefined;
			await panel.getByRole("button", { name: "Close activity" }).click();
			await trigger.click();
			await panel.getByText("No comments yet.").waitFor();
			abandoned(Response.json({}, { status: 500 }));
			await page.waitForTimeout(100);
			expect(await panel.getByRole("alert").count()).toBe(0);
			expect(await panel.getByText("No comments yet.").isVisible()).toBe(true);
			expect(reads).toBe(4);
		} finally {
			release?.(Response.json(empty));
			await browser.close();
			await server.stop(true);
		}
	}, 120_000);
}
