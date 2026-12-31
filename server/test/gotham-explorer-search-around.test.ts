import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { pauseSoon } from "./clock-pause";

const type = (apiName: string, displayName: string, pluralDisplayName: string) => ({
	apiName, displayName, pluralDisplayName, primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } },
});
const types = [type("airports", "Airport", "Airports"), type("flights", "Flight", "Flights")];
const objects = {
	airports: [{ __apiName: "airports", __primaryKey: "SFO +/%", name: "Hub West" }, { __apiName: "airports", __primaryKey: "OAK", name: "Hub East" }],
	flights: [{ __apiName: "flights", __primaryKey: "f1", name: "West arrival" }, { __apiName: "flights", __primaryKey: "f2", name: "East arrival" }],
};

test("start an exploration across a link from one Home search hit", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const requests: string[] = [];
	let failLinks = false;
	let pendingLinks: Promise<void> | undefined;
	let releaseLinks: (() => void) | undefined;
	const server = Bun.serve({ port: 0, async fetch(request) {
		const { pathname } = new URL(request.url);
		if (pathname === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (pathname === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (pathname.endsWith("/objectTypes")) return Response.json({ data: types });
		if (pathname.endsWith("/outgoingLinkTypes")) {
			if (failLinks) {
				failLinks = false;
				return new Response(null, { status: 503 });
			}
			await pendingLinks;
			return Response.json({ data: pathname.includes("/airports/") ? [{ apiName: "arrivals", displayName: "Arriving flights", objectTypeApiName: "flights", cardinality: "MANY" }] : [] });
		}
		if (pathname.includes("/links/arrivals")) {
			const key = decodeURIComponent(pathname.split("/").at(-3) ?? "");
			requests.push(key);
			return Response.json({ data: key === "SFO +/%" ? [objects.flights[0]] : [objects.flights[1]] });
		}
		if (pathname.endsWith("/objects/airports")) return Response.json({ data: objects.airports, totalCount: "2" });
		if (pathname.endsWith("/objects/flights")) return Response.json({ data: objects.flights, totalCount: "2" });
		if (pathname.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		const home = `http://localhost:${server.port}/workspace/objectExplorer?q=Hub`;
		await page.goto(home);
		failLinks = true;
		const trigger = page.getByRole("button", { name: "Search around Hub West" });
		await trigger.focus();
		await trigger.dispatchEvent("keydown", { key: "Enter", keyCode: 13, isComposing: true });
		expect(await trigger.getAttribute("aria-expanded")).not.toBe("true");
		await trigger.press("Enter", { timeout: 8_000 });
		const retry = page.getByRole("menuitem", { name: "Could not load linked object types. Try again" });
		await retry.waitFor();
		pendingLinks = new Promise<void>((resolve) => { releaseLinks = resolve; });
		await retry.press("Enter");
		await page.getByText("Loading linked object types", { exact: true }).waitFor();
		expect(await page.locator(".gx-oe-around-menu").evaluate((menu) => menu === document.activeElement)).toBe(true);
		releaseLinks?.();
		const link = page.getByRole("menuitem", { name: "Arriving flights" });
		await link.waitFor();
		await page.keyboard.press("Home");
		expect(await link.evaluate((item) => item === document.activeElement)).toBe(true);
		const nativeDefaultAllowed = await link.evaluate((item) => [
			{ key: "Enter", keyCode: 13, isComposing: true },
			{ key: "Enter", keyCode: 229 },
			{ key: " ", keyCode: 32, isComposing: true },
			{ key: " ", keyCode: 229 },
		].every((init) => item.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }))));
		expect(nativeDefaultAllowed).toBe(true);
		expect(page.url()).toBe(home);
		expect(await link.count()).toBe(1);
		await page.clock.install();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.down("Enter");
		expect(page.url()).toBe(home);
		expect(await trigger.evaluate((button) => button === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-oe-around-portal").first().evaluate((portal) => (portal as HTMLElement).inert)).toBe(true);
		await page.clock.resume();
		await link.waitFor({ state: "detached" });
		await page.keyboard.up("Enter");
		expect(await trigger.getAttribute("aria-expanded")).not.toBe("true");
		expect(await trigger.evaluate((button) => button === document.activeElement)).toBe(true);
		expect(page.url()).toBe(home);
		const eastAround = page.getByRole("button", { name: "Search around Hub East" });
		expect(await eastAround.evaluate((button) => getComputedStyle(button).opacity)).toBe("0");
		await page.locator(".gx-oe-hit-row", { hasText: "Hub East" }).hover();
		expect(await eastAround.evaluate((button) => getComputedStyle(button).opacity)).toBe("1");
		await page.locator(".gx-oe-input input").hover();
		expect(page.url()).toBe(home);
		await trigger.click({ timeout: 5_000 });
		await link.waitFor({ timeout: 5_000 });
		expect(await trigger.evaluate((button) => getComputedStyle(button).opacity)).toBe("1");
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.down("Space");
		await page.clock.resume();
		await link.waitFor({ state: "detached" });
		await page.keyboard.up("Space");
		expect(await trigger.getAttribute("aria-expanded")).not.toBe("true");
		await trigger.click({ timeout: 5_000 });
		await link.waitFor({ timeout: 5_000 });
		await page.keyboard.press("Tab");
		await link.waitFor({ state: "detached", timeout: 5_000 });
		const eastTitle = page.locator(".gx-oe-hit", { hasText: "Hub East" });
		expect(await eastTitle.evaluate((button) => button === document.activeElement)).toBe(true);
		await trigger.click({ timeout: 5_000 });
		await link.waitFor({ timeout: 5_000 });
		await eastAround.locator("svg").first().click({ timeout: 5_000 });
		await page.waitForFunction(() => document.querySelectorAll(".gx-oe-around-menu").length === 1 && document.querySelector(".gx-oe-around-menu")?.contains(document.activeElement), undefined, { timeout: 5_000 });
		await page.keyboard.press("Escape");
		await link.waitFor({ state: "detached", timeout: 5_000 });
		expect(await eastAround.evaluate((button) => button === document.activeElement)).toBe(true);
		await trigger.click({ timeout: 5_000 });
		await link.press("Enter", { timeout: 5_000 });
		await page.getByRole("link", { name: "West arrival", exact: true }).waitFor({ timeout: 5_000 });
		expect(await page.locator(".gx-xp-step-text").allTextContents()).toEqual(["Keeping objects with Primary Key property values matching any of SFO +/%", "Linked Arriving flights"]);
		expect(await page.getByText("Objects", { exact: true }).count()).toBeGreaterThan(0);
		expect(requests).toEqual(["SFO +/%"]);
		await page.reload();
		await page.getByRole("link", { name: "West arrival", exact: true }).waitFor();
		expect(await page.getByRole("link", { name: "East arrival", exact: true }).count()).toBe(0);
		expect(requests).toEqual(["SFO +/%", "SFO +/%"]);
		await page.goBack();
		await page.locator(".gx-oe-hit", { hasText: "Hub East" }).click();
		await page.waitForURL("**/workspace/dossier?object=airports/OAK");
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?q=arrival`);
		const emptyTrigger = page.getByRole("button", { name: "Search around West arrival" });
		await emptyTrigger.focus();
		await emptyTrigger.evaluate((button) => {
			button.dispatchEvent(new KeyboardEvent("keydown", { key: " ", keyCode: 32, isComposing: true, bubbles: true, cancelable: true }));
			button.dispatchEvent(new KeyboardEvent("keyup", { key: " ", keyCode: 32, isComposing: false, bubbles: true, cancelable: true }));
		});
		expect(await emptyTrigger.getAttribute("aria-expanded")).not.toBe("true");
		await emptyTrigger.press("Enter");
		await page.getByText("No linked object types", { exact: true }).waitFor();
		expect(await page.locator(".gx-oe-around-menu").evaluate((menu) => menu === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.locator(".gx-oe-around-menu").waitFor({ state: "detached" });
		expect(await emptyTrigger.evaluate((button) => button === document.activeElement)).toBe(true);
		await page.setViewportSize({ width: 320, height: 653 });
		await emptyTrigger.click();
		await page.getByText("No linked object types", { exact: true }).waitFor();
		const compactBounds = await page.evaluate(() => {
			const row = document.querySelector(".gx-oe-hit-row");
			const menu = document.querySelector(".gx-oe-around-menu");
			if (!row || !menu) throw new Error("Missing compact Search around controls");
			const rect = menu.getBoundingClientRect();
			return { rowOverflow: row.scrollWidth - row.clientWidth, left: rect.left, right: rect.right, innerWidth: window.innerWidth };
		});
		expect(compactBounds.rowOverflow).toBeLessThanOrEqual(1);
		expect(compactBounds.left).toBeGreaterThanOrEqual(0);
		expect(compactBounds.right).toBeLessThanOrEqual(compactBounds.innerWidth);
	} finally {
		releaseLinks?.();
		await browser.close();
		server.stop(true);
	}
}, 60_000);
