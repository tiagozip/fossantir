import { expect, test } from "bun:test";
import { chromium } from "playwright";

const mount = async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	return Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
};

test.each([1165, 320])("object profile distinguishes loading, empty, failed and superseded requests at %d px", async (width) => {
	const server = await mount();
	const origin = `http://localhost:${server.port}`;
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	const gate = Promise.withResolvers<void>();
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.endsWith("/slow")) {
				await gate.promise;
				await route.fulfill({ json: { __apiName: "inv_people", __primaryKey: "slow", name: "Old profile" } }).catch(() => {});
			} else if (path.endsWith("/changed")) {
				await route.fulfill({ json: { __apiName: "inv_people", __primaryKey: "changed" } });
			} else if (path.endsWith("/missing")) {
				await route.fulfill({ status: 404, json: {} });
			} else {
				await route.fulfill({ json: { __apiName: "inv_people", __primaryKey: "empty" } });
			}
		});
		await page.route("**/api/v2/ontologies/fossantir/objectTypes/inv_people/outgoingLinkTypes", (route) => route.fulfill({ json: { data: [] } }));
		await page.route("**/gotham/api/v1/dossiers", (route) => route.fulfill({ json: { data: [{ id: "template", title: "Linked template", template: true, objects: ["inv_people/empty"] }] } }));
		await page.goto(`${origin}/workspace/dossier?object=inv_people/slow`);
		await page.getByRole("status", { name: "Loading object" }).waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/dossier?object=inv_people/empty");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("No properties on this object.").waitFor();
		const more = page.getByRole("button", { name: "More actions" });
		await more.press("Enter");
		await page.getByRole("menuitem", { name: "Copy primary key" }).waitFor();
		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			await page.getByRole("menuitem", { name: "Copy primary key" }).evaluate((element, options) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", ...options, bubbles: true, cancelable: true })), options);
			await page.waitForTimeout(300);
			expect(await page.getByRole("menuitem", { name: "Copy primary key" }).isVisible()).toBe(true);
		}
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Copy primary key" }).waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More actions");
		expect(await more.evaluate((element) => element === document.activeElement)).toBe(true);
		for (const key of ["Tab", "Shift+Tab"]) {
			await more.press("Enter");
			const copy = page.getByRole("menuitem", { name: "Copy primary key" });
			await copy.focus();
			expect(await copy.evaluate((item) => {
				item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
				return document.activeElement?.getAttribute("aria-label");
			})).toBe("More actions");
			await page.keyboard.press(key);
			await copy.waitFor({ state: "hidden" });
			const next = page.getByRole("button", { name: "New dossier", exact: true });
			expect(await (key === "Tab" ? next.last() : next.first()).evaluate((element) => element === document.activeElement)).toBe(true);
		}
		await more.press("Enter");
		await page.getByRole("menuitem", { name: "Copy primary key" }).waitFor();
		const collapseOutside = page.getByRole("button", { name: "Collapse sections" });
		await collapseOutside.click();
		await page.getByRole("menuitem", { name: "Copy primary key" }).waitFor({ state: "hidden" });
		expect(await page.getByRole("button", { name: "Expand sections" }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Expand sections" }).click();
		await page.getByText("No dated linked objects.").waitFor();
		await page.getByText("No dossier links this object yet.").waitFor();
		await more.press("Enter");
		await page.getByRole("menuitem", { name: "Copy primary key" }).waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/dossier?object=inv_people/changed");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("status", { name: "Loading object" }).waitFor();
		await page.getByRole("menuitem", { name: "Copy primary key" }).waitFor({ state: "hidden" });
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/dossier?object=inv_people/empty");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("No dossier links this object yet.").waitFor();
		await more.press("Enter");
		const copyKey = page.getByRole("menuitem", { name: "Copy primary key" });
		await copyKey.waitFor();
		await copyKey.press("Enter");
		await copyKey.waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More actions");
		expect(await more.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.getByText("Linked template", { exact: true }).count()).toBe(0);
		const sections = page.getByRole("complementary", { name: "Sections" });
		const collapse = sections.getByRole("button", { name: "Collapse sections" });
		expect(await collapse.getAttribute("aria-expanded")).toBe("true");
		await collapse.press("Enter");
		const expand = sections.getByRole("button", { name: "Expand sections" });
		expect(await expand.getAttribute("aria-expanded")).toBe("false");
		expect(await sections.getByRole("tab", { name: "Overview" }).count()).toBe(0);
		await expand.press("Enter");
		await sections.getByRole("tab", { name: "Overview" }).waitFor();
		expect(await collapse.getAttribute("aria-expanded")).toBe("true");
		expect(await collapse.evaluate((element) => element === document.activeElement)).toBe(true);
		gate.resolve();
		await page.waitForTimeout(100);
		expect(await page.getByText("Old profile").count()).toBe(0);
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/dossier?object=inv_people/missing");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("Could not load object").waitFor();
		await page.getByRole("button", { name: "All dossiers" }).click();
		await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
	} finally {
		gate.resolve();
		await browser?.close();
		await server.stop(true);
	}
});

test.each([1165, 320])("closing profile actions cannot copy or navigate at %d px", async (width) => {
	const server = await mount();
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { sessionStorage.setItem("copied", text); } } });
		});
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/test", (route) => route.fulfill({ json: { __apiName: "inv_people", __primaryKey: "test" } }));
		await page.goto(`http://localhost:${server.port}/workspace/dossier?object=inv_people/test`);
		const more = page.getByRole("button", { name: "More actions" });
		for (const name of ["Copy link", "Copy primary key", "Copy properties as JSON", "All dossiers"]) {
			await more.press("Enter");
			const item = page.getByRole("menuitem", { name, exact: true });
			await item.waitFor();
			await item.evaluate((element) => {
				element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
				(element as HTMLElement).click();
			});
			await item.waitFor({ state: "hidden" });
			expect(await page.evaluate(() => sessionStorage.getItem("copied"))).toBeNull();
			expect(new URL(page.url()).searchParams.get("object")).toBe("inv_people/test");
		}
		await more.press("Enter");
		await page.keyboard.press("Tab");
		expect(await page.getByRole("menuitem", { name: "Copy link", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Copy primary key", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		expect(await page.getByRole("menuitem", { name: "All dossiers", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Copy link", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Home");
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Shift+Tab");
		await page.getByRole("menuitem", { name: "Copy link", exact: true }).waitFor({ state: "hidden", timeout: 3000 });
		await more.press("Enter");
		const firstItem = page.getByRole("menuitem", { name: "Copy link", exact: true });
		await firstItem.focus();
		await page.keyboard.press("Tab");
		expect(await page.getByRole("menuitem", { name: "Copy primary key", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Shift+Tab");
		expect(await firstItem.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await firstItem.waitFor({ state: "hidden" });
		for (const key of ["Tab", "Shift+Tab"]) {
			await more.press("Enter");
			const edge = page.getByRole("menuitem", { name: key === "Tab" ? "All dossiers" : "Copy link", exact: true });
			await edge.focus();
			await page.keyboard.press(key);
			await edge.waitFor({ state: "hidden" });
			const target = page.getByRole("button", { name: "New dossier", exact: true });
			expect(await (key === "Tab" ? target.last() : target.first()).evaluate((element) => element === document.activeElement)).toBe(true);
		}
		for (const key of ["Tab", "Shift+Tab"]) {
			for (let attempt = 0; attempt < 8; attempt++) {
				await more.press("Enter");
				const item = page.getByRole("menuitem", { name: "Copy link", exact: true });
				await item.focus();
				await page.keyboard.press("Escape");
				await page.keyboard.press(key);
				await item.waitFor({ state: "hidden" });
				const target = page.getByRole("button", { name: "New dossier", exact: true });
				expect(await (key === "Tab" ? target.last() : target.first()).evaluate((element) => element === document.activeElement)).toBe(true);
			}
		}
		for (const key of ["Tab", "Shift+Tab"]) {
			await more.press("Enter");
			const copy = page.getByRole("menuitem", { name: "Copy primary key", exact: true });
			await copy.press("Enter");
			await page.keyboard.press(key);
			await copy.waitFor({ state: "hidden" });
			const target = page.getByRole("button", { name: "New dossier", exact: true });
			expect(await (key === "Tab" ? target.last() : target.first()).evaluate((element) => element === document.activeElement)).toBe(true);
		}
		expect(await page.evaluate(() => sessionStorage.getItem("copied"))).toBe("test");
		await more.press("Enter");
		const stale = page.getByRole("menuitem", { name: "Copy link", exact: true });
		await stale.waitFor();
		await stale.evaluate((element) => {
			element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			(document.querySelector('[aria-label="More actions"]') as HTMLElement).click();
			(element as HTMLElement).click();
		});
		expect(await page.evaluate(() => sessionStorage.getItem("copied"))).toBe("test");
		await stale.waitFor({ state: "hidden" });
		await more.click();
		await page.getByRole("menuitem", { name: "Copy primary key", exact: true }).click();
		expect(await page.evaluate(() => sessionStorage.getItem("copied"))).toBe("test");
	} finally {
		await browser?.close();
		await server.stop(true);
	}
}, 240_000);

test("abandoned clipboard failure stays isolated after returning to the same profile", async () => {
	const server = await mount();
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1165, height: 701 } });
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "clipboard", { value: { writeText: () => new Promise<void>((_resolve, reject) => { (window as unknown as { rejectCopy: () => void }).rejectCopy = () => reject(new Error("Denied")); }) } });
		});
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/*", (route) => route.fulfill({ json: { __apiName: "inv_people", __primaryKey: new URL(route.request().url()).pathname.split("/").pop() } }));
		await page.goto(`http://localhost:${server.port}/workspace/dossier?object=inv_people/first`);
		const more = page.getByRole("button", { name: "More actions" });
		await more.click();
		await page.getByRole("menuitem", { name: "Copy primary key", exact: true }).click();
		for (const key of ["second", "first"]) {
			await page.evaluate((key) => {
				history.pushState(null, "", `/workspace/dossier?object=inv_people/${key}`);
				dispatchEvent(new PopStateEvent("popstate"));
			}, key);
			await page.getByText("No properties on this object.").waitFor();
		}
		await page.evaluate(() => (window as unknown as { rejectCopy: () => void }).rejectCopy());
		await page.waitForTimeout(100);
		expect(await page.getByRole("alert").filter({ hasText: "Could not copy." }).count()).toBe(0);
	} finally {
		await browser?.close();
		await server.stop(true);
	}
}, 240_000);

test.each([1165, 320])("profile section tabs use arrow focus and keyboard activation at %d px", async (width) => {
	const server = await mount();
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		const ontology = "**/api/v2/ontologies/fossantir";
		await page.route(`${ontology}/objects/inv_people/test`, (route) => route.fulfill({ json: { __apiName: "inv_people", __primaryKey: "test" } }));
		await page.route(`${ontology}/objectTypes/inv_people/outgoingLinkTypes`, (route) => route.fulfill({ json: { data: [{ apiName: "related", displayName: "Related people", objectTypeApiName: "inv_people", cardinality: "MANY" }] } }));
		await page.route(`${ontology}/objects/inv_people/test/links/related?*`, (route) => route.fulfill({ json: { data: [] } }));
		await page.goto(`http://localhost:${server.port}/workspace/dossier?object=inv_people/test`);
		const overview = page.getByRole("tab", { name: "Overview" });
		const related = page.getByRole("tab", { name: /Related people/ });
		await related.waitFor();
		await overview.focus();
		await page.keyboard.press("ArrowDown");
		expect(await related.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await overview.getAttribute("aria-selected")).toBe("true");
		await page.keyboard.press("Enter");
		expect(await related.getAttribute("aria-selected")).toBe("true");
		await page.getByRole("heading", { name: "Related people" }).waitFor();
		await page.keyboard.press("ArrowUp");
		expect(await overview.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Space");
		expect(await overview.getAttribute("aria-selected")).toBe("true");
	} finally {
		await browser?.close();
		await server.stop(true);
	}
}, 240_000);

test("linked data failures offer independent retries without showing empty results", async () => {
	const server = await mount();
	const origin = `http://localhost:${server.port}`;
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	const links = Promise.withResolvers<void>();
	const dossiers = Promise.withResolvers<void>();
	let failLinks = true;
	let failDossiers = true;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1165, height: 701 } });
		const ontology = "**/api/v2/ontologies/fossantir";
		await page.route(`${ontology}/objects/inv_people/test`, (route) => route.fulfill({ json: { __apiName: "inv_people", __primaryKey: "test" } }));
		await page.route(`${ontology}/objectTypes/inv_people/outgoingLinkTypes`, (route) =>
			route.fulfill({ json: { data: [{ apiName: "related", displayName: "Related people", objectTypeApiName: "inv_people", cardinality: "MANY" }] } }),
		);
		await page.route(`${ontology}/objects/inv_people/test/links/related?*`, async (route) => {
			if (failLinks) return route.fulfill({ status: 503, json: {} });
			await links.promise;
			await route.fulfill({ json: { data: [] } });
		});
		await page.route("**/gotham/api/v1/dossiers", async (route) => {
			if (failDossiers) return route.fulfill({ status: 503, json: {} });
			await dossiers.promise;
			await route.fulfill({ json: { data: [{ id: "report", title: "Recovered report", objects: ["inv_people/test"] }] } });
		});
		await page.goto(`${origin}/workspace/dossier?object=inv_people/test`);
		const linkedError = page.getByRole("alert").filter({ hasText: "Could not load linked objects." });
		const dossierError = page.getByRole("alert").filter({ hasText: "Could not load linked dossiers." });
		await linkedError.waitFor({ timeout: 5000 });
		await dossierError.waitFor({ timeout: 5000 });
		expect(await page.getByText("No dated linked objects.").count()).toBe(0);
		expect(await page.getByText("No dossier links this object yet.").count()).toBe(0);
		failLinks = false;
		await linkedError.getByRole("button", { name: "Retry" }).press("Enter");
		await page.getByRole("status", { name: "Loading linked objects" }).waitFor();
		expect(await page.getByRole("heading", { name: "Timeline" }).evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await dossierError.isVisible()).toBe(true);
		links.resolve();
		await page.getByText("No dated linked objects.").waitFor();
		const metric = page.getByRole("button", { name: "0 Related people", exact: true });
		await metric.focus();
		expect(await metric.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe("none");
		await metric.press("Enter");
		await page.getByRole("heading", { name: "Related people" }).waitFor();
		const relatedTab = page.getByRole("tab", { name: /Related people/ });
		expect(await relatedTab.getAttribute("aria-selected")).toBe("true");
		expect(await relatedTab.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.getByRole("tab", { name: "Overview" }).click();
		await metric.press("Space");
		await page.getByRole("heading", { name: "Related people" }).waitFor();
		expect(await relatedTab.getAttribute("aria-selected")).toBe("true");
		expect(await relatedTab.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.getByRole("tab", { name: "Overview" }).click();
		await page.getByRole("button", { name: "Collapse sections" }).click();
		await metric.press("Enter");
		await page.getByRole("heading", { name: "Related people" }).waitFor();
		const sectionsNav = page.getByRole("complementary", { name: "Sections" });
		expect(await sectionsNav.evaluate((element) => element === document.activeElement)).toBe(true);
		const expand = page.getByRole("button", { name: "Expand sections" });
		await expand.press("Enter");
		await page.getByRole("tab", { name: "Overview" }).click();
		failDossiers = false;
		await dossierError.getByRole("button", { name: "Retry" }).press("Enter");
		await page.getByRole("status", { name: "Loading linked dossiers" }).waitFor();
		expect(await page.getByRole("heading", { name: "Dossiers", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.getByText("No dated linked objects.").isVisible()).toBe(true);
		dossiers.resolve();
		await page.getByRole("button", { name: /Recovered report/ }).waitFor();
	} finally {
		links.resolve();
		dossiers.resolve();
		await browser?.close();
		await server.stop(true);
	}
});
