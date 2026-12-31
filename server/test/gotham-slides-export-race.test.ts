import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { slidesPptx } from "../lib/gotham-slides-export";

for (const scenario of ["rename", "edit", "failed-edit-save", "saved-revert", "unsaved-revert", "revert-before-export", "revert-during-save", "switch", "unchanged", "unchanged-save", "identical-pending-save"] as const) {
	test(`document export suppresses stale downloads: ${scenario}`, async () => {
		const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
		expect(build.success).toBe(true);
		const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
		const decks = ["a", "b"].map((id) => ({ id: `deck-${id}`, title: `Briefing ${id.toUpperCase()}`, slides: [{ id: `s-${id}`, kind: "text", title: `Slide ${id.toUpperCase()}`, body: "Original body" }], revision: 1, updatedAt: "2026-01-01T00:00:00Z" }));
		const started = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const intermediateStarted = Promise.withResolvers<void>();
		const releaseIntermediate = Promise.withResolvers<void>();
		const exportOrDuplicate = Promise.withResolvers<"export" | "duplicate PUT">();
		const putBodies: string[] = [];
		let putsAtExport = 0;
		let bodyAtExport: string | undefined;
		const revertBeforeExport = scenario === "revert-before-export" || scenario === "revert-during-save";
		const rendered: { title: string; body: string }[] = [];
		const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
			if (path === "/gotham/api/v1/decks/deck-a/export/pptx") {
				putsAtExport = putBodies.length;
				bodyAtExport = decks[0].slides[0].body;
				exportOrDuplicate.resolve("export");
				started.resolve();
				await release.promise;
				const deck = decks[0];
				rendered.push({ title: deck.title, body: deck.slides[0].body });
				return new Response(slidesPptx(deck.title, deck.slides), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.presentationml.presentation" } });
			}
			const deck = decks.find((item) => path === `/gotham/api/v1/decks/${item.id}`);
			if (deck) {
				if (request.method === "PUT") {
					const update = await request.json();
					putBodies.push(update.slides[0].body);
					if (scenario === "identical-pending-save" && putBodies.length > 1) {
						exportOrDuplicate.resolve("duplicate PUT");
						return new Response(null, { status: 503 });
					}
					if (scenario === "failed-edit-save" && putBodies.length === 1) return new Response(null, { status: 503 });
					if ((revertBeforeExport && update.slides[0].body === "Intermediate body") || scenario === "identical-pending-save") {
						intermediateStarted.resolve();
						await releaseIntermediate.promise;
					}
					Object.assign(deck, update, { revision: deck.revision + 1 });
				}
				return Response.json(deck);
			}
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		} });
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.addInitScript(() => {
				const clicks: string[] = [];
				const intermediateSaved = Promise.withResolvers<void>();
				Object.assign(window, { exportClicks: clicks, exportBodyRead: false, intermediateSaved: intermediateSaved.promise });
				const json = Response.prototype.json;
				Response.prototype.json = async function () {
					const body = await json.call(this);
					if (this.url.endsWith("/decks/deck-a") && body.slides?.[0]?.body === "Intermediate body") {
						const channel = new MessageChannel();
						channel.port1.onmessage = () => {
							intermediateSaved.resolve();
							channel.port1.close();
							channel.port2.close();
						};
						channel.port2.postMessage(null);
					}
					return body;
				};
				const blob = Response.prototype.blob;
				Response.prototype.blob = async function () {
					const body = await blob.call(this);
					if (this.url.endsWith("/deck-a/export/pptx")) requestAnimationFrame(() => Object.assign(window, { exportBodyRead: true }));
					return body;
				};
				const click = HTMLAnchorElement.prototype.click;
				HTMLAnchorElement.prototype.click = function () {
					if (this.download) clicks.push(this.download);
					click.call(this);
				};
			});
			if (revertBeforeExport || scenario === "saved-revert" || scenario === "unsaved-revert" || scenario === "identical-pending-save" || scenario === "failed-edit-save") {
				await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
				await page.clock.pauseAt(new Date("2026-01-02T00:00:00Z"));
			}
			const downloads: string[] = [];
			page.on("download", (download) => downloads.push(download.suggestedFilename()));
			await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
			const exportButton = page.getByRole("button", { name: "Export", exact: true });
			const powerpoint = page.getByRole("menuitem", { name: /^PowerPoint/ });
			const exportDeck = async () => {
				await exportButton.click();
				await powerpoint.click();
			};
			const openDeck = async (name: string) => {
				await page.getByRole("button", { name: "Decks", exact: true }).click();
				await page.getByRole("menuitem", { name, exact: true }).click();
			};
			const save = page.getByRole("button", { name: "Save", exact: true });
			const body = page.locator("#gx-sl-f-body");
			const savedStatus = page.getByText(/^Saved at /);
			if (revertBeforeExport) {
				await save.click();
				await savedStatus.waitFor();
				await body.fill("Intermediate body");
				await save.click();
				await intermediateStarted.promise;
				await body.fill("Original body");
				if (scenario === "revert-before-export") {
					releaseIntermediate.resolve();
					await page.evaluate(() => (window as unknown as { intermediateSaved: Promise<void> }).intermediateSaved);
				}
				expect(putBodies).toEqual(["Original body", "Intermediate body"]);
			}
			if (scenario === "identical-pending-save") {
				await body.fill("Pending body");
				await save.click();
				await intermediateStarted.promise;
			}
			await exportDeck();
			if (scenario === "revert-during-save" || scenario === "identical-pending-save") releaseIntermediate.resolve();
			if (scenario === "identical-pending-save") expect(await exportOrDuplicate.promise).toBe("export");
			await started.promise;
			if (scenario === "failed-edit-save") {
				await body.fill("Edited body");
				await save.click();
				await page.getByRole("button", { name: "Retry Save" }).waitFor();
				expect(putBodies).toEqual(["Edited body"]);
			} else if (scenario === "rename" || scenario === "edit" || scenario === "saved-revert" || scenario === "unchanged-save") {
				if (scenario === "rename") {
					await page.locator(".gx-sl-title").click();
					await page.locator(".gx-sl-title input").fill("Renamed briefing");
					await page.locator(".gx-sl-title input").press("Enter");
				} else if (scenario !== "unchanged-save") await body.fill("Edited body");
				const saveDeck = async () => {
					const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/decks/deck-a"));
					await save.click();
					expect((await saved).status()).toBe(200);
					await savedStatus.waitFor();
				};
				await saveDeck();
				if (scenario === "saved-revert") {
					await body.fill("Original body");
					await saveDeck();
				}
			} else if (scenario === "unsaved-revert") {
				await body.fill("Transient body");
				await body.fill("Original body");
				expect(putBodies).toEqual([]);
			} else if (scenario === "switch") {
				await openDeck("Briefing B");
				await page.waitForFunction(() => (document.querySelector("#gx-sl-f-title") as HTMLInputElement)?.value === "Slide B");
			}
			const response = page.waitForResponse((value) => value.url().endsWith("/deck-a/export/pptx"));
			const expectedDownload = scenario === "unchanged" || scenario === "unchanged-save" || scenario === "identical-pending-save" || revertBeforeExport;
			const download = expectedDownload ? page.waitForEvent("download").catch(() => undefined) : undefined;
			release.resolve();
			expect((await response).status()).toBe(200);
			if (expectedDownload) {
				expect(rendered[0]).toEqual({ title: "Briefing A", body: scenario === "identical-pending-save" ? "Pending body" : "Original body" });
				if (scenario === "identical-pending-save") {
					expect(bodyAtExport).toBe("Pending body");
					expect(putsAtExport).toBe(1);
					expect(putBodies).toEqual(["Pending body"]);
				}
				if (revertBeforeExport) {
					expect(putsAtExport).toBe(3);
					expect(putBodies).toEqual(["Original body", "Intermediate body", "Original body"]);
				}
				if (scenario === "unchanged-save") {
					expect(decks[0].revision).toBe(2);
					await exportButton.click();
					await powerpoint.and(page.locator(':not([aria-disabled="true"])')).waitFor();
					expect(await page.getByText("Deck changed during export. Try again.", { exact: true }).count()).toBe(0);
				}
				const file = await download;
				if (!file) throw new Error("Expected a download for the unchanged deck");
				expect(file.suggestedFilename()).toBe("Briefing A.pptx");
				expect(Buffer.from(await Bun.file(await file.path()).arrayBuffer())).toEqual(slidesPptx(decks[0].title, decks[0].slides));
			} else {
				if (scenario === "switch") {
					await page.waitForFunction(() => (window as unknown as { exportBodyRead: boolean }).exportBodyRead);
					expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-b");
					expect(await page.getByText("Deck changed during export. Try again.", { exact: true }).count()).toBe(0);
					await openDeck("Briefing A");
				} else expect(rendered[0]).toEqual({ title: scenario === "rename" ? "Renamed briefing" : "Briefing A", body: scenario === "edit" ? "Edited body" : "Original body" });
				await exportButton.click();
				await powerpoint.and(page.locator(':not([aria-disabled="true"])')).waitFor();
				expect(await page.evaluate(() => (window as unknown as { exportClicks: string[] }).exportClicks)).toEqual([]);
				expect(downloads).toEqual([]);
				if (scenario !== "switch") {
					expect(await page.getByText("Deck changed during export. Try again.", { exact: true }).isVisible()).toBe(true);
					const retrySave = page.getByRole("button", { name: "Retry Save" });
					if (scenario === "failed-edit-save") expect(await retrySave.isVisible()).toBe(true);
					const retry = page.waitForEvent("download");
					await powerpoint.click();
					const file = await retry;
					if (scenario === "failed-edit-save") {
						expect(putBodies).toEqual(["Edited body", "Edited body"]);
						expect(rendered[1].body).toBe("Edited body");
						await retrySave.waitFor({ state: "hidden" });
					}
					expect(file.suggestedFilename()).toBe(`${decks[0].title}.pptx`);
					expect(Buffer.from(await Bun.file(await file.path()).arrayBuffer())).toEqual(slidesPptx(decks[0].title, decks[0].slides));
				}
			}
		} finally {
			release.resolve();
			releaseIntermediate.resolve();
			await browser.close();
			server.stop(true);
		}
	});
}
