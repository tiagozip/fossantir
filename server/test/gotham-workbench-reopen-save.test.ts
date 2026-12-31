import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("reopening a board during autosave retains its pending edit", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const initial = { id: "case", title: "Library access", type: "case", pk: "case", stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [], starred: false };
	let stored = { name: "First board", cards: [initial] };
	let writes = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 30,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(blueprint + css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/boards/one") {
				if (request.method === "PUT") {
					const value = await request.json() as typeof stored;
					if (++writes === 1) { requested.resolve(); await release.promise; }
					stored = value;
				}
				return Response.json({ id: "one", ...stored });
			}
			if (path === "/gotham/api/v1/boards/two") return Response.json({ id: "two", name: "Second board", cards: [{ ...initial, id: "other", title: "Other case" }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=one`);
		await page.getByRole("button", { name: /Library access/ }).click();
		await page.getByRole("button", { name: "Star card", exact: true }).click();
		await requested.promise;
		const open = (id: string) => page.evaluate((board) => { history.pushState(null, "", `?board=${board}`); dispatchEvent(new PopStateEvent("popstate")); }, id);
		await open("two");
		await page.getByRole("button", { name: /Other case/ }).waitFor();
		await open("one");
		await page.getByRole("button", { name: /Library access/ }).click();
		expect(await page.getByRole("button", { name: "Unstar card", exact: true }).count()).toBe(1);
		release.resolve();
		await page.getByRole("button", { name: "Move to Triage now" }).click();
		for (let i = 0; i < 100 && (writes < 2 || stored.cards[0].stage !== "triage"); i++) await Bun.sleep(100);
		expect(stored.cards[0].starred).toBe(true);
		expect(stored.cards[0].stage).toBe("triage");
		await page.reload();
		await page.getByRole("button", { name: /Library access/ }).click();
		expect(await page.getByRole("button", { name: "Unstar card", exact: true }).count()).toBe(1);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
}, 120_000);

test("a stale board read that resolves after a committed save keeps the saved data and still accepts newer remote updates", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const putHeld = Promise.withResolvers<void>();
	const putRelease = Promise.withResolvers<void>();
	const getHeld = Promise.withResolvers<void>();
	const getRelease = Promise.withResolvers<void>();
	const initial = { id: "case", title: "Library access", type: "case", pk: "case", stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [], starred: false };
	let version = 1;
	let stored: Record<string, unknown> = { name: "First board", cards: [initial] };
	let updatedAt = new Date(Date.UTC(2025, 0, 1, 0, 0, version)).toISOString();
	const bump = () => { version++; updatedAt = new Date(Date.UTC(2025, 0, 1, 0, 0, version)).toISOString(); };
	let gatedGets = 0;
	let gateReads = false;
	let writes = 0;
	const reads: string[] = [];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 30,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(blueprint + css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/boards/one") {
				if (request.method === "PUT") {
					const value = await request.json() as Record<string, unknown>;
					if (++writes === 1) { putHeld.resolve(); await putRelease.promise; }
					stored = value;
					bump();
					return Response.json({ id: "one", ...stored, updatedAt });
				}
				const snapshot = { id: "one", ...stored, updatedAt };
				reads.push(JSON.stringify((snapshot.cards as { starred: boolean }[])[0].starred));
				if (gateReads && ++gatedGets === 1) { getHeld.resolve(); await getRelease.promise; }
				return Response.json(snapshot);
			}
			if (path === "/gotham/api/v1/boards/two") return Response.json({ id: "two", name: "Second board", cards: [{ ...initial, id: "other", title: "Other case" }], updatedAt: "2025-01-01T00:00:00.000Z" });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=one`);
		await page.getByRole("button", { name: /Library access/ }).click();
		await page.getByRole("button", { name: "Star card", exact: true }).click();
		await putHeld.promise;
		const open = (id: string) => page.evaluate((board) => { history.pushState(null, "", `?board=${board}`); dispatchEvent(new PopStateEvent("popstate")); }, id);
		await open("two");
		await page.getByRole("button", { name: /Other case/ }).waitFor();
		gateReads = true;
		await open("one");
		await getHeld.promise;
		expect(reads.at(-1)).toBe("false");
		putRelease.resolve();
		for (let i = 0; i < 100 && stored.cards && !(stored.cards as { starred: boolean }[])[0].starred; i++) await Bun.sleep(50);
		await Bun.sleep(300);
		getRelease.resolve();
		await page.getByRole("button", { name: /Library access/ }).click();
		await page.getByRole("button", { name: "Unstar card", exact: true }).waitFor();
		expect(await page.getByRole("button", { name: "Unstar card", exact: true }).count()).toBe(1);

		stored = { name: "First board", cards: [{ ...initial, starred: true, stage: "review" }] };
		bump();
		await open("two");
		await page.getByRole("button", { name: /Other case/ }).waitFor();
		await open("one");
		await page.getByRole("button", { name: /Library access/ }).click();
		await page.getByRole("button", { name: "Unstar card", exact: true }).waitFor();
		expect(await page.getByText("Review", { exact: false }).count()).toBeGreaterThan(0);
	} finally {
		putRelease.resolve();
		getRelease.resolve();
		await browser.close();
		server.stop(true);
	}
}, 120_000);
