import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";
import { holdShellPoll } from "./shell-poll";

const ROOT = join(import.meta.dir, "../..");
const WEB = join(ROOT, "web/gotham");
const BLUEPRINT = join(ROOT, "node_modules/@blueprintjs");
const MAPLIBRE = join(ROOT, "node_modules/maplibre-gl/dist");

const buildAssets = async () => {
	const result = await Bun.build({
		entrypoints: [join(WEB, "main.tsx")],
		target: "browser",
		format: "iife",
		minify: true,
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	if (!result.success) throw new Error(result.logs.map((l) => l.message).join("\n"));
	const js = (await result.outputs.find((o) => o.path.endsWith(".js"))?.text()) ?? "";
	const own = (await result.outputs.find((o) => o.path.endsWith(".css"))?.text()) ?? "";
	const core = await Bun.file(join(BLUEPRINT, "core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(BLUEPRINT, "select/lib/css/blueprint-select.css")).text();
	const maplibre = await Bun.file(join(MAPLIBRE, "maplibre-gl.css")).text();
	return { js, css: `${core}\n${select}\n${maplibre}\n${own}` };
};

test("slides recovers when the initial deck list request fails", async () => {
	const assets = await buildAssets();
	const browser = await chromium.launch();
	const retry = Promise.withResolvers<void>();
	const deepLink = Promise.withResolvers<void>();
	const staleLink = Promise.withResolvers<void>();
	const delayedList = Promise.withResolvers<void>();
	let holdList = false;
	const linkRetry = Promise.withResolvers<void>();
	let linkAttempts = 0;
	const metadata = Promise.withResolvers<void>();
	const metadataRetry = Promise.withResolvers<void>();
	let detailCalls = 0;
	let typeCalls = 0;
	let deckCalls = 0;
	let failing = true;
	let saveCalls = 0;
	const pageResponse = Bun.serve({
		port: 0,
		idleTimeout: 0,
		fetch: async (req) => {
			const url = new URL(req.url);
			if (url.pathname === "/workspace/slidesHomeApp") {
				return new Response(
					'<!doctype html><html lang="en" class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/gotham/assets/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/gotham/assets/app.js"></script></body></html>',
					{ headers: { "content-type": "text/html; charset=utf-8" } },
				);
			}
			if (url.pathname === "/gotham/assets/app.js") {
				return new Response(assets.js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			}
			if (url.pathname === "/gotham/assets/app.css") {
				return new Response(assets.css, { headers: { "content-type": "text/css; charset=utf-8" } });
			}
			if (url.pathname === "/gotham/api/settings") {
				return Response.json({
					product: "gotham",
					admin: true,
					defaults: { gaiaBasemap: "satellite", gaiaMode: "map", workbenchStages: ["Intake", "Triage", "In progress", "Review", "Done"] },
					apps: { slides: { label: "Slides", enabled: true } },
				});
			}
			if (url.pathname === "/gotham/api/users/me") {
				return Response.json({ id: "u-slides", username: "analyst", displayName: "Analyst", email: "analyst@example.com", initials: "AN", isAdmin: true });
			}
			if (url.pathname === "/gotham/api/users/me/prefs") {
				return Response.json({ stars: [], favorites: [], muted: [], seen: {} });
			}
			if (url.pathname === "/gotham/api/presence") {
				return Response.json({ users: [] });
			}
			if (url.pathname === "/gotham/api/v1/notifications" || url.pathname === "/gotham/api/v1/boards" || url.pathname === "/gotham/api/v1/channels" || url.pathname === "/gotham/api/v1/messages") {
				return Response.json({ data: [] });
			}
			if (url.pathname === "/api/v2/ontologies/fossantir/objectTypes") {
				typeCalls += 1;
				if (typeCalls === 1) {
					await metadata.promise;
					return new Response("Unavailable", { status: 503 });
				}
				await metadataRetry.promise;
				return Response.json({ data: [] });
			}
			if (url.pathname.startsWith("/gotham/api/v1/decks/") && req.method === "GET") {
				detailCalls += 1;
				if (url.pathname.endsWith("recover")) {
					linkAttempts += 1;
					if (linkAttempts === 1) return new Response("Unavailable", { status: 503 });
					await linkRetry.promise;
					return Response.json({ id: "ri.gotham-artifact.0-0.deck.recover", title: "Recovered briefing", slides: [{ id: "recovered", kind: "text", title: "Overview", body: "" }] });
				}
				if (url.pathname.endsWith("stale")) {
					await staleLink.promise;
					return Response.json({ id: "ri.gotham-artifact.0-0.deck.stale", title: "Stale briefing", slides: [{ id: "stale-1", kind: "text", title: "Old", body: "" }] });
				}
				await deepLink.promise;
				return Response.json({ id: "ri.gotham-artifact.0-0.deck.briefing-1", title: "Harbor readiness", slides: [{ id: "s1", kind: "text", title: "Situation", body: "Dock status is normal." }, { id: "s2", kind: "text", title: "Preliminary information", body: "" }] });
			}
			if (url.pathname.startsWith("/gotham/api/v1/decks/") && req.method === "DELETE") return new Response(null, { status: 204 });
			if (url.pathname.startsWith("/gotham/api/v1/decks/") && req.method === "PUT") {
				saveCalls += 1;
				if (saveCalls === 1) return new Response("Unavailable", { status: 503 });
				return Response.json({ updatedAt: "2026-01-01T10:45:00Z" });
			}
			if (url.pathname === "/gotham/api/v1/decks") {
				deckCalls += 1;
				if (failing) return new Response("unavailable", { status: 503 });
				await retry.promise;
				if (holdList) await delayedList.promise;
				return Response.json({
					data: [
						...(holdList ? [{ id: "ri.gotham-artifact.0-0.deck.other", title: "Other briefing", slides: [] }, { id: "ri.gotham-artifact.0-0.deck.third", title: "Third briefing", slides: [] }] : []),
						{
							id: "ri.gotham-artifact.0-0.deck.briefing-1",
							title: "Harbor readiness",
							slides: [
								{ id: "s1", kind: "text", title: "Situation", body: "Dock status is normal." },
								{ id: "s2", kind: "text", title: "Preliminary information", body: "" },
							],
							createdAt: "2026-01-01T00:00:00.000Z",
							updatedAt: "2026-01-01T00:00:00.000Z",
						},
					],
				});
			}
			return Response.json({});
		},
	});
	try {
		const page = await browser.newPage();
		await holdShellPoll(page);
		await page.goto(`http://localhost:${pageResponse.port}/workspace/slidesHomeApp`);
		await page.getByText("Could not load decks").waitFor({ state: "visible", timeout: 20_000 });
		expect(await page.getByText("No decks yet").count()).toBe(0);
		failing = false;
		const callsBeforeRetry = deckCalls;
		const retryList = page.getByRole("button", { name: "Retry", exact: true });
		await retryList.focus();
		await retryList.press("Enter");
		await page.getByLabel("Loading decks").waitFor({ state: "visible" });
		expect(await page.getByRole("button", { name: "Decks", exact: true }).evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await page.getByText("Could not load decks").count()).toBe(0);
		retry.resolve();
		await page.getByText("Pick a deck").waitFor({ state: "visible", timeout: 20_000 });
		await page.getByText("Harbor readiness").waitFor({ state: "visible", timeout: 20_000 });
		for (const width of [600, 320, 200]) {
			await page.setViewportSize({ width, height: 480 });
			const pickerBox = await page.locator(".gx-sl-picklist").boundingBox();
			expect(pickerBox ? pickerBox.x >= -1 && pickerBox.x + pickerBox.width <= width + 1 : false).toBe(true);
		}
		await page.setViewportSize({ width: 1157, height: 480 });
		expect(await page.getByRole("button", { name: "Decks", exact: true }).evaluate((node) => document.activeElement === node)).toBe(true);
		expect(callsBeforeRetry).toBeGreaterThanOrEqual(1);
		expect(deckCalls - callsBeforeRetry).toBe(1);
		await page.locator(".gx-sl-picklist").getByRole("menuitem", { name: "Harbor readiness" }).click();
		const rows = page.locator(".gx-sl-section");
		await rows.nth(1).waitFor();
		const selected = rows.nth(0);
		expect(await selected.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgb(231, 233, 238)");
		expect(await selected.evaluate((node) => getComputedStyle(node).boxShadow)).toBe("none");
		expect(await selected.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(28, 33, 39)");
		expect(await selected.locator(".bp6-button-text").evaluate((node) => getComputedStyle(node).color)).toBe("rgb(28, 33, 39)");
		await rows.nth(1).click();
		expect(await rows.nth(1).getAttribute("class")).toContain("gx-active");
		expect(await rows.nth(1).getAttribute("aria-pressed")).toBe("true");
		expect(await rows.nth(0).getAttribute("class")).not.toContain("gx-active");
		expect(await rows.nth(0).getAttribute("aria-pressed")).toBe("false");
		const thumbnailsToggle = page.getByRole("button", { name: "Thumbnails", exact: true });
		if (await thumbnailsToggle.count()) await thumbnailsToggle.click();
		const thumbnails = page.locator(".gx-sl-thumb");
		expect(await thumbnails.nth(1).getAttribute("aria-pressed")).toBe("true");
		expect(await thumbnails.nth(0).getAttribute("aria-pressed")).toBe("false");
		await thumbnails.nth(0).click();
		expect(await thumbnails.nth(0).getAttribute("aria-pressed")).toBe("true");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		const alert = page.getByRole("alert").filter({ hasText: "Could not save changes." });
		const saveRetry = alert.getByRole("button", { name: "Retry Save" });
		await saveRetry.focus();
		await saveRetry.press("Enter");
		await page.locator("output.gx-sl-status").filter({ hasText: "Saved at" }).waitFor();
		expect(await page.getByRole("button", { name: "Save", exact: true }).evaluate((node) => node === document.activeElement)).toBe(true);
		expect(await alert.count()).toBe(0);
		expect(saveCalls).toBe(2);
		await page.addStyleTag({ content: "html.bp6-dark body.bp6-dark .gx-sl-form .bp6-input { background: #fff; box-shadow: inset 0 0 0 1px #c5cbd3; color: #1c2127; font-size: 12px; }" });
		await rows.last().focus();
		await page.keyboard.press("Tab");
		expect(await page.locator("#gx-sl-f-title").evaluate((el) => document.activeElement === el)).toBe(true);
		const focusOutline = await page.locator("#gx-sl-f-title").evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth, focusVisible: el.matches(":focus-visible") }));
		expect(focusOutline.focusVisible).toBe(true);
		expect(focusOutline.style).toBe("solid");
		expect(focusOutline.width).toBe("2px");
		await page.getByRole("button", { name: "Add text slide", exact: true }).hover();
		const deckTrigger = page.getByRole("button", { name: "Decks", exact: true });
		await deckTrigger.focus();
		await deckTrigger.press("Enter");
		await page.getByRole("menuitem", { name: "New deck" }).waitFor({ state: "visible" });
		expect(await page.getByRole("menuitem", { name: "Harbor readiness" }).evaluate((node) => node.classList.contains("bp6-active"))).toBe(true);
		expect(await page.getByRole("menuitem", { name: "Delete deck" }).evaluate((node) => node.classList.contains("bp6-intent-danger"))).toBe(true);
		const currentDeck = page.getByRole("menuitem", { name: "Harbor readiness" });
		const newDeck = page.getByRole("menuitem", { name: "New deck" });
		const deleteDeck = page.getByRole("menuitem", { name: "Delete deck" });
		await page.waitForFunction(() => document.activeElement?.textContent === "Harbor readiness", undefined, { timeout: 2_000 });
		expect(await currentDeck.getAttribute("aria-current")).toBe("true");
		await page.keyboard.press("ArrowDown");
		expect(await newDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("End");
		expect(await deleteDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await currentDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("ArrowUp");
		expect(await deleteDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Home");
		expect(await currentDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "New deck" }).waitFor({ state: "hidden" });
		expect(await deckTrigger.evaluate((node) => document.activeElement === node)).toBe(true);
		const objectTrigger = page.getByRole("button", { name: "Add object slide", exact: true });
		await objectTrigger.focus();
		await objectTrigger.press("Enter");
		await page.getByLabel("Loading object types").waitFor({ state: "visible" });
		expect(await page.getByPlaceholder("Search objects").count()).toBe(0);
		metadata.resolve();
		const retryTypes = page.getByRole("button", { name: "Retry object types", exact: true });
		await retryTypes.focus();
		await retryTypes.press("Enter");
		await page.getByLabel("Loading object types").waitFor();
		expect(await page.getByPlaceholder("Search objects").count()).toBe(0);
		expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
		await objectTrigger.click();
		const retryResponse = page.waitForResponse((response) => response.url().includes("/api/v2/ontologies/fossantir/objectTypes") && response.status() === 200);
		metadataRetry.resolve();
		await retryResponse;
		await page.locator(".gx-sl-picker").waitFor({ state: "hidden" });
		expect(await objectTrigger.evaluate((node) => document.activeElement === node)).toBe(true);
		await objectTrigger.press("Enter");
		await page.getByPlaceholder("Search objects").waitFor({ state: "visible" });
		expect(typeCalls).toBe(2);
		await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "Search objects");
		expect(await page.getByPlaceholder("Search objects").evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByPlaceholder("Search objects").waitFor({ state: "hidden" });
		expect(await objectTrigger.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.getByRole("button", { name: "Delete slide", exact: true }).click();
		await page.getByRole("button", { name: "Delete slide", exact: true }).click();
		await page.getByText("Empty deck", { exact: true }).waitFor({ state: "visible" });
		expect(await page.getByRole("button", { name: "Present", exact: true }).isDisabled()).toBe(true);
		await page.goto(`http://localhost:${pageResponse.port}/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.briefing-1`);
		await page.locator(".gx-sl-section").nth(1).click();
		const detailResponse = page.waitForResponse((response) => response.url().includes("/gotham/api/v1/decks/") && response.request().method() === "GET");
		deepLink.resolve();
		await detailResponse;
		expect(detailCalls).toBeGreaterThan(0);
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Harbor readiness" }).waitFor({ state: "visible" });
		expect(await page.locator(".gx-sl-section").nth(1).getAttribute("aria-pressed")).toBe("true");
		await page.goto(`http://localhost:${pageResponse.port}/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.stale`);
		await page.getByRole("heading", { name: "Pick a deck" }).waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.briefing-1");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator(".gx-sl-head .gx-sl-title").filter({ hasText: "Harbor readiness" }).waitFor({ state: "visible" });
		const staleResponse = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/decks/ri.gotham-artifact.0-0.deck.stale"));
		staleLink.resolve();
		await staleResponse;
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Harbor readiness" }).waitFor();
		expect(new URL(page.url()).searchParams.get("deck")).toBe("ri.gotham-artifact.0-0.deck.briefing-1");
		expect(await page.getByText("Stale briefing").count()).toBe(0);
		holdList = true;
		await page.goto(`http://localhost:${pageResponse.port}/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.briefing-1`);
		await page.locator(".gx-sl-section").first().waitFor();
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete deck", exact: true }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete deck", exact: true }).click();
		await page.waitForURL((url) => !url.searchParams.has("deck"));
		await page.getByLabel("Loading decks").waitFor();
		expect(await page.getByRole("heading", { name: "No decks yet", exact: true }).count()).toBe(0);
		delayedList.resolve();
		const picker = page.locator(".gx-sl-picklist");
		const otherDeck = picker.getByRole("menuitem", { name: "Other briefing" });
		await otherDeck.waitFor();
		await page.waitForFunction(() => !document.querySelector(".bp6-overlay-open"));
		await otherDeck.focus();
		const thirdDeck = picker.getByRole("menuitem", { name: "Third briefing" });
		await page.keyboard.press("ArrowDown");
		expect(await thirdDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await otherDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("End");
		expect(await thirdDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Home");
		expect(await otherDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await picker.getByRole("menuitem", { name: "Harbor readiness" }).count()).toBe(0);
		await page.goto(`http://localhost:${pageResponse.port}/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.recover`);
		const linkError = page.getByRole("alert").filter({ hasText: "Could not open deck." });
		const retryLink = linkError.getByRole("button", { name: "Retry opening deck" });
		await linkError.waitFor({ timeout: 20_000 });
		expect(await linkError.evaluate((node) => node.classList.contains("bp6-callout") && node.classList.contains("bp6-intent-danger"))).toBe(true);
		await retryLink.click({ timeout: 4_000 });
		await linkError.locator("button:disabled").waitFor({ timeout: 4_000 });
		expect(await retryLink.isDisabled()).toBe(true);
		linkRetry.resolve();
		await page.locator(".gx-sl-head .gx-sl-title").filter({ hasText: "Recovered briefing" }).waitFor();
		expect(await page.getByRole("button", { name: "Decks", exact: true }).evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await linkError.count()).toBe(0);
		expect(linkAttempts).toBe(2);
	} finally {
		linkRetry.resolve();
		delayedList.resolve();
		retry.resolve();
		deepLink.resolve();
		staleLink.resolve();
		metadata.resolve();
		metadataRetry.resolve();
		await browser.close();
		pageResponse.stop(true);
	}
}, 900_000);
