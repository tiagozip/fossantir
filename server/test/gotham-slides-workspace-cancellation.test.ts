import { expect, test } from "bun:test";
import { chromium } from "playwright";

const canceled = { type: "Airport", pk: "APT-1" };
const unrelated = { type: "Airport", pk: "APT-2" };

test.each([false, true])("a successful deletion save retires an import whose first write failed (pre-import write pending: %s)", async (preImportPending) => {
	const build = await Bun.build({
		entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`],
		target: "browser",
		define: { "process.env.NODE_ENV": '"production"' },
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const overview = { id: "s1", kind: "text", title: "Overview", body: "" };
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [overview], revision: 0, updatedAt: "2026-01-01T00:00:00Z" };
	const objectTypes = Promise.withResolvers<void>();
	const preImportWrite = Promise.withResolvers<void>();
	const importWrite = Promise.withResolvers<void>();
	const deleteWrite = Promise.withResolvers<void>();
	const retryWrite = Promise.withResolvers<void>();
	const steps = [...(preImportPending ? [{ gate: preImportWrite, ok: true }] : []), { gate: importWrite, ok: false }, { gate: deleteWrite, ok: false }, { gate: retryWrite, ok: true }];
	let writes = 0;
	let canceledLookups = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch: async (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") {
				if (preImportPending) await objectTypes.promise;
				return Response.json({ data: [] });
			}
			if (path === `/api/v2/ontologies/fossantir/objects/${canceled.type}/${canceled.pk}`) {
				canceledLookups++;
				return Response.json({ __apiName: canceled.type, __primaryKey: canceled.pk, name: "Harbor airport" });
			}
			if (path === `/api/v2/ontologies/fossantir/objects/${unrelated.type}/${unrelated.pk}`) return new Response(null, { status: 404 });
			if (path === `/gotham/api/v1/decks/${deck.id}`) {
				if (req.method !== "PUT") return Response.json(deck);
				const step = steps[writes++];
				const next = await req.json();
				await step?.gate.promise;
				if (step && !step.ok) return new Response("temporarily unavailable", { status: 503 });
				if (next.revision !== deck.revision) return new Response("conflict", { status: 409 });
				Object.assign(deck, next, { revision: deck.revision + 1 });
				return Response.json(deck);
			}
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', {
				headers: { "content-type": "text/html" },
			});
		},
	});
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		const transfers = [canceled, unrelated];
		await page.addInitScript((refs) => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("gotham.workspace", JSON.stringify(refs));
		}, transfers);
		const queued = () => page.evaluate(() => JSON.parse(localStorage.getItem("gotham.workspace") ?? "[]"));
		const nextWrite = () => page.waitForRequest((req) => req.method() === "PUT" && req.url().endsWith(`/decks/${deck.id}`));
		const retrySave = page.getByRole("button", { name: "Retry Save", exact: true });
		const first = nextWrite();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=${deck.id}`);
		const sections = page.locator(".gx-sl-section");
		if (preImportPending) {
			await page.getByRole("button", { name: "Save", exact: true }).click();
			expect((await first).postDataJSON()).toMatchObject({ title: deck.title, slides: [overview] });
		}
		const importing = preImportPending ? nextWrite() : first;
		objectTypes.resolve();
		if (preImportPending) await sections.nth(1).waitFor();
		else await importing;
		await page.getByRole("button", { name: "Delete slide", exact: true }).click();
		expect(await sections.allTextContents()).toHaveLength(1);
		preImportWrite.resolve();
		const importRequest = await importing;
		expect(importRequest.postDataJSON().slides).toEqual([overview, expect.objectContaining({ kind: "object", object: expect.objectContaining(canceled) })]);
		expect(await queued()).toEqual(transfers);
		const deletion = nextWrite();
		importWrite.resolve();
		expect((await importRequest.response())?.status()).toBe(503);
		expect((await deletion).postDataJSON().slides).toEqual([overview]);
		expect(await queued()).toEqual(transfers);
		deleteWrite.resolve();
		await retrySave.waitFor();
		expect(await queued()).toEqual(transfers);
		const retry = nextWrite();
		await retrySave.click();
		expect((await retry).postDataJSON().slides).toEqual([overview]);
		expect(await queued()).toEqual(transfers);
		retryWrite.resolve();
		await page.getByText(/^Saved at /).waitFor();
		expect(deck.slides).toEqual([overview]);
		expect(await queued()).toEqual([unrelated]);

		await page.reload();
		await page.getByText("Some objects could not be added to the deck.").waitFor();
		expect(await sections.allTextContents()).toHaveLength(1);
		expect(canceledLookups).toBe(1);
		expect(writes).toBe(steps.length);
		expect(await queued()).toEqual([unrelated]);
	} finally {
		objectTypes.resolve();
		for (const { gate } of steps) gate.resolve();
		await browser.close();
		server.stop(true);
	}
});
