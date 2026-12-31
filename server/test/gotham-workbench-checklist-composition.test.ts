import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["enter", "space"] as const)("composing %s on a requirement does not toggle it", async (mode) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({
				id: "case-board",
				name: "Case review",
				cards: [{ id: "c1", type: "case", pk: "1", title: "Permit review", stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2025-10-20T12:00:00Z", log: [] }],
			});
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		await page.getByRole("button", { name: /Permit review/ }).click();
		const requirement = page.getByRole("button", { name: /Verify details/ });
		await requirement.waitFor();
		await requirement.focus();
		const key = mode === "enter" ? "Enter" : " ";
		const code = mode === "enter" ? "Enter" : "Space";
		const keyCode = mode === "enter" ? 13 : 32;
		await requirement.evaluate((node, detail) => {
			const composing = new KeyboardEvent("keydown", { key: detail.key, code: detail.code, bubbles: true, cancelable: true, keyCode: detail.keyCode });
			Object.defineProperty(composing, "isComposing", { value: true });
			node.dispatchEvent(composing);
			const down = new KeyboardEvent("keydown", { key: "Process", code: detail.code, bubbles: true, cancelable: true, keyCode: 229 });
			Object.defineProperty(down, "isComposing", { value: true });
			node.dispatchEvent(down);
			node.dispatchEvent(new KeyboardEvent("keyup", { key: detail.key, code: detail.code, bubbles: true, cancelable: true, keyCode: detail.keyCode }));
		}, { key, code, keyCode });
		await page.waitForTimeout(100);
		expect(await requirement.getAttribute("aria-pressed")).toBe("false");
		await requirement.evaluate((node, detail) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: detail.key, code: detail.code, bubbles: true, cancelable: true, keyCode: detail.keyCode }));
			const interrupt = new KeyboardEvent("keydown", { key: "Process", code: detail.code, bubbles: true, cancelable: true, keyCode: 229 });
			Object.defineProperty(interrupt, "isComposing", { value: true });
			node.dispatchEvent(interrupt);
			node.dispatchEvent(new KeyboardEvent("keyup", { key: detail.key, code: detail.code, bubbles: true, cancelable: true, keyCode: detail.keyCode }));
		}, { key, code, keyCode });
		await page.waitForTimeout(100);
		expect(await requirement.getAttribute("aria-pressed")).toBe("false");
		await requirement.press(mode === "enter" ? "Enter" : "Space");
		expect(await requirement.getAttribute("aria-pressed")).toBe("true");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
