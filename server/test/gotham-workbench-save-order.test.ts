import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([false, true])("Workbench serializes writes and continues after a rejected predecessor: %s", async (rejectFirst) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-save-order.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const release = Promise.withResolvers<void>();
	const first = Promise.withResolvers<void>();
	const writes: number[] = [];
	let stored = 0;
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (request.method === "PUT") {
			const data = await request.json();
			writes.push(data.revision);
			if (data.revision === 1) {
				first.resolve();
				await release.promise;
				if (rejectFirst) return Response.json({}, { status: 503 });
			}
			stored = data.revision;
			return Response.json({ id: "board", ...data });
		}
		return new Response('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}`);
		await page.getByRole("button", { name: "Save first" }).click();
		await first.promise;
		await page.getByRole("button", { name: "Save second" }).click();
		await page.waitForTimeout(100);
		expect(writes).toEqual([1]);
		release.resolve();
		for (let attempt = 0; attempt < 100 && stored !== 2; attempt++) await page.waitForTimeout(20);
		expect(writes).toEqual([1, 2]);
		expect(stored).toBe(2);
	} finally {
		release.resolve();
		await browser.close();
		await server.stop(true);
	}
});
