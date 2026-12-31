import { beforeAll, expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const deckPath = "/gotham/api/v1/decks";
const first = {
	id: "deck-a",
	title: "Briefing A",
	revision: 0,
	updatedAt: "2026-01-01T00:00:00Z",
	slides: [{ id: "s-a", kind: "object", title: "Harbor airport", body: "", object: { type: "Airport", pk: "APT-1", title: "Harbor airport", props: [] } }],
};
const second = {
	...first,
	id: "deck-b",
	title: "Briefing B",
	slides: [{ id: "s-b", kind: "text", title: "Slide B", body: "" }],
};
let js: string | undefined;

beforeAll(async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
});

const withHeldRequest = async (method: "PUT" | "DELETE", run: (page: Page, started: Promise<void>, release: () => void) => Promise<void>) => {
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const browser = await chromium.launch();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === deckPath) return Response.json({ data: [first, second] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
			if (path === `${deckPath}/${first.id}`) {
				if (request.method === method) {
					const draft = method === "PUT" ? await request.json() : null;
					started.resolve();
					await release.promise;
					return method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ ...first, ...draft, revision: 1 });
				}
				return Response.json(first);
			}
			if (path === `${deckPath}/${second.id}`) return Response.json(second);
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			Element.prototype.requestFullscreen = () => Promise.reject(new Error("Fullscreen unavailable"));
		});
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=${first.id}`);
		await run(page, started.promise, release.resolve);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
};

test.each(["during", "after"])("Open in Dossier stays canceled when its save succeeds %s presentation", async (timing) => {
	await withHeldRequest("PUT", async (page, started, release) => {
		const title = page.locator("#gx-sl-f-title");
		await title.fill("Updated harbor airport");
		await page.getByRole("button", { name: "Open in Dossier", exact: true }).click();
		await started;
		await page.getByRole("button", { name: "Present", exact: true }).click();
		const presented = page.locator(".gx-sl-present-frame");
		expect(await presented.getByRole("heading").textContent()).toBe("Updated harbor airport");
		const exit = page.getByRole("button", { name: "Exit presentation", exact: true });
		if (timing === "after") await exit.click();

		const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith(`/decks/${first.id}`));
		release();
		const response = await saved;
		expect(response.ok()).toBe(true);
		if (timing === "during") {
			await response.finished();
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			expect(await presented.isVisible()).toBe(true);
			expect(new URL(page.url()).pathname).toBe("/workspace/slidesHomeApp");
			await exit.click();
		}
		await page.getByText(/^Saved at /).waitFor();
		expect(new URL(page.url()).pathname).toBe("/workspace/slidesHomeApp");
		expect(new URL(page.url()).searchParams.get("deck")).toBe(first.id);
		expect(await title.inputValue()).toBe("Updated harbor airport");
	});
});

test("deleting the presented deck exits presentation before opening another deck", async () => {
	await withHeldRequest("DELETE", async (page, started, release) => {
		const decks = page.getByRole("button", { name: "Decks", exact: true });
		const present = page.getByRole("button", { name: "Present", exact: true });
		await present.waitFor();
		await decks.click();
		await page.getByRole("menuitem", { name: "Delete deck", exact: true }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete deck", exact: true }).click();
		await started;
		await present.click();
		const presented = page.locator(".gx-sl-present-frame");
		expect(await presented.locator(".gx-sl-band").textContent()).toBe(first.title);

		release();
		await page.waitForURL("**/workspace/slidesHomeApp");
		await decks.click();
		expect(await page.getByRole("menuitem", { name: first.title, exact: true }).count()).toBe(0);
		await page.getByRole("menuitem", { name: second.title, exact: true }).click();
		await page.waitForURL(`**/workspace/slidesHomeApp?deck=${second.id}`);
		const title = page.locator("#gx-sl-f-title");
		await title.or(presented).waitFor();
		expect(await presented.count()).toBe(0);
		expect(await title.inputValue()).toBe("Slide B");
		expect(await page.evaluate(() => document.fullscreenElement === null)).toBe(true);

		await present.click();
		expect(await presented.locator(".gx-sl-band").textContent()).toBe(second.title);
	});
});
