import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-public-links-browser-"));
let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

const call = (path: string, init: RequestInit = {}) => fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });

beforeAll(async () => {
	server = await startServer("fossantir_test_public_links_browser", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "public-links-browser-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	cookie = (await login(server.origin, "admin", "public-links-browser-pass")).cookie;
	expect((await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) })).ok).toBe(true);
	expect((await call("/fossantir/api/admin/public-links", { method: "PUT", body: JSON.stringify({ enabled: true }) })).ok).toBe(true);
}, 240_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

const editLabels = ["Save", "Share", "Insert", "Bold", "Undo", "Unlink object", "Add text slide", "Add object slide", "Delete slide", "Move slide up", "Export", "Add text", "Link selected objects", "Find objects", "Collapse toolbar", "Add card", "Draw annotation", "Create object"];

const editControls = (page: Page) =>
	page.evaluate((labels) => {
		const found: string[] = [];
		for (const el of document.querySelectorAll<HTMLElement>("button, a, [role=button], [role=menuitem]")) {
			const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
			if (labels.includes(name) && !(el as HTMLButtonElement).disabled) found.push(name);
		}
		for (const el of document.querySelectorAll<HTMLElement>("[contenteditable=true], textarea:not([disabled]), input:not([disabled]):not([type=checkbox])")) found.push(el.tagName.toLowerCase());
		return found;
	}, editLabels);

const offSnapshot = (urls: string[], linkPath: string) =>
	urls
		.map((raw) => new URL(raw))
		.filter((url) => url.origin === server.origin && url.pathname !== linkPath && url.pathname !== `${linkPath}/data` && !url.pathname.startsWith("/s/assets/"))
		.map((url) => url.pathname);

const shots = process.env.PUBLIC_LINK_SHOTS;

test("the share dialog toggle publishes a link that opens logged out", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Quay report", content: [{ type: "p", spans: [{ text: "Two cranes idle." }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		await page.getByLabel("Dossier text").waitFor();
		await page.getByRole("button", { name: /^Share/ }).click();
		const toggle = page.getByLabel("Anyone with the link can view");
		await toggle.waitFor();
		expect(await toggle.isChecked()).toBe(false);
		await page.getByText("Anyone with the link can view").click();
		const input = page.getByRole("textbox", { name: "Public link" });
		await input.waitFor();
		const href = await input.inputValue();
		expect(href).toMatch(new RegExp(`^${server.origin}/s/[A-Za-z0-9_-]{43}$`));
		await page.getByRole("button", { name: "Copy public link" }).click();
		await page.getByText("Public link copied.").waitFor();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(href);

		const outside = await browser.newContext();
		const viewer = await outside.newPage();
		const linkPath = new URL(href).pathname;
		const requests: string[] = [];
		viewer.on("request", (request) => requests.push(request.url()));
		const response = await viewer.goto(href);
		expect(response?.status()).toBe(200);
		expect(new URL(viewer.url()).pathname).toBe(linkPath);
		await viewer.locator(".gx-shell.bp6-dark .gx-bar-public").waitFor();
		await viewer.locator(".gx-main .gx-ds .gx-ds-doc").getByText("Two cranes idle.").waitFor();
		await viewer.getByRole("heading", { name: "Quay report", level: 1 }).waitFor();
		const signIn = viewer.locator("a.gx-bar-signin", { hasText: "Sign in" });
		expect(await signIn.getAttribute("href")).toBe(`/login?return=${encodeURIComponent(linkPath)}`);
		expect(await viewer.locator(".gx-bar-search, .gx-bar-menus, .gx-bar-share, .gx-ds-panel-search").count()).toBe(0);
		expect(await editControls(viewer)).toEqual([]);
		expect(offSnapshot(requests, linkPath)).toEqual([]);

		await page.getByText("Anyone with the link can view").click();
		await input.waitFor({ state: "detached" });
		expect((await viewer.goto(href))?.status()).toBe(404);
		expect(await viewer.locator('meta[property^="og:"], meta[name^="twitter:"], link[rel="alternate"]').count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("decks and graphs open logged out in the real slides and graph views", async () => {
	const types = (await call("/api/v2/ontologies/fossantir/objectTypes?pageSize=50").then((r) => r.json())).data as { apiName: string }[];
	let objects: { __primaryKey: string; __apiName: string }[] = [];
	for (const type of types) {
		objects = ((await call(`/api/v2/ontologies/fossantir/objects/${type.apiName}?pageSize=3`).then((r) => r.json()).catch(() => ({ data: [] }))).data ?? []).map((o: { __primaryKey: string }) => ({ ...o, __apiName: type.apiName }));
		if (objects.length >= 2) break;
	}
	expect(objects.length).toBeGreaterThan(1);
	const [first, second] = objects;
	const deck = await call("/gotham/api/v1/decks", {
		method: "POST",
		body: JSON.stringify({ title: "Morning briefing", slides: [{ id: "a", kind: "text", title: "Overview", body: "Opening line" }, { id: "b", kind: "object", title: "Subject", body: "Key person", object: { type: first.__apiName, pk: String(first.__primaryKey), title: "x", props: [] } }] }),
	}).then((r) => r.json());
	const graph = await call("/gotham/api/v1/graphs", {
		method: "POST",
		body: JSON.stringify({
			title: "Network",
			nodes: [{ type: first.__apiName, pk: String(first.__primaryKey), x: -120, y: 0 }, { type: second.__apiName, pk: String(second.__primaryKey), x: 120, y: 40 }],
			edges: [{ id: "e1", from: `${first.__apiName}:${first.__primaryKey}`, to: `${second.__apiName}:${second.__primaryKey}`, label: "knows" }],
			notes: [{ id: "n1", x: 0, y: 160, text: "Met twice" }],
		}),
	}).then((r) => r.json());
	const dossier = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Harbor brief", content: [{ type: "h1", spans: [{ text: "Harbor brief" }] }, { type: "p", spans: [{ text: "Ships at berth four." }] }], objects: [`${first.__apiName}/${first.__primaryKey}`] }),
	}).then((r) => r.json());
	const cases = [
		{ name: "dossier", item: dossier, app: "dossier?dossier", view: ".gx-ds .gx-ds-doc", text: "Ships at berth four." },
		{ name: "slides", item: deck, app: "slidesHomeApp?deck", view: ".gx-sl .gx-sl-stage", text: "Opening line" },
		{ name: "graph", item: graph, app: "graph?graph", view: ".gg-graph .gg-canvas", text: "knows" },
	];
	const browser = await chromium.launch({ headless: true });
	try {
		const signedIn = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await signedIn.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const outside = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		for (const { name, item, app, view, text } of cases) {
			const { link } = await call(`/gotham/api/public-links/${encodeURIComponent(item.id)}`, { method: "POST", body: "{}" }).then((r) => r.json());
			const viewer = await outside.newPage();
			const requests: string[] = [];
			viewer.on("request", (request) => requests.push(request.url()));
			expect((await viewer.goto(`${server.origin}${link.path}`))?.status()).toBe(200);
			await viewer.locator(".gx-shell.bp6-dark .gx-bar-public").waitFor();
			await viewer.locator(`.gx-main ${view}`).waitFor();
			await viewer.locator(".gx-main").getByText(text).first().waitFor();
			expect(await editControls(viewer)).toEqual([]);
			if (name === "dossier") expect(await viewer.getByRole("button", { name: "Activity", exact: true }).count()).toBe(0);
			expect(offSnapshot(requests, link.path)).toEqual([]);
			if (!shots) {
				await viewer.close();
				continue;
			}
			await viewer.waitForTimeout(800);
			await viewer.screenshot({ path: join(shots, `${name}-public.png`) });
			const owner = await signedIn.newPage();
			await owner.goto(`${server.origin}/workspace/${app}=${encodeURIComponent(item.id)}`);
			await owner.locator(`.gx-main ${view}`).waitFor();
			await owner.locator(".gx-main").getByText(text).first().waitFor();
			await owner.waitForTimeout(800);
			await owner.screenshot({ path: join(shots, `${name}-app.png`) });
			await owner.close();
			await viewer.close();
		}
	} finally {
		await browser.close();
	}
}, 240_000);

const moreEditLabels = ["Search this map", "Add a task", "Log an update", "Room actions", "Confirm", "Dismiss", "Actions", "Send to Gaia", "Mark in", "Add observation", "Delete observation", "Simulation parameters", "Open Simulation Parameters", "New exploration", "New document", "Tag", "Tag object", "Add to graph", "Add to map", "Live tracks", "Board", "Comments", "Add layer", "Drawing tools", "Edit selection"];

const signedInOnly = (page: Page) => page.locator('[aria-label*="inbox" i], [aria-label*="notification" i], .gx-bar-inbox, .gx-bar-search, .gx-bar-menus, .gx-bar-share, .gx-bar-star').count();

const tileHosts = /^(mt[0-3]\.google\.com|server\.arcgisonline\.com)$/;

test("every other kind opens logged out in its real view, read only", async () => {
	const get = (path: string) => call(path).then((r) => r.json());
	const post = (kind: string, body: unknown) => call(`/gotham/api/v1/${kind}`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
	const me = await get("/gotham/api/users/me");
	const assets = (await get("/api/v2/ontologies/fossantir/objects/tracked_assets?pageSize=2")).data as { __primaryKey: string; name?: string }[];
	const airports = (await get("/api/v2/ontologies/fossantir/objects/airports?pageSize=1")).data as { __primaryKey: string }[];
	const now = new Date().toISOString();
	const cases = [
		{ name: "gaia", item: await post("maps", { title: "Fleet map" }), app: "gaiaHomeApp?map", view: ".gx-gaia", text: "Tracked assets" },
		{
			name: "warroom",
			item: await post("rooms", {
				title: "Harbor watch",
				status: "active",
				objects: assets.map((o) => ({ type: "tracked_assets", pk: String(o.__primaryKey), title: String(o.name ?? o.__primaryKey) })),
				tasks: [{ id: "t1", text: "Check berth four", owner: me.id, done: false }],
				members: [me.id],
				log: [{ id: "l1", at: now, author: me.id, text: "Two cranes idle" }],
			}),
			app: "operation?room",
			view: ".gx-wr",
			text: "Room summary",
		},
		{ name: "sheets", item: await post("sheets", { title: "Asset sheet", objectType: "tracked_assets" }), app: "sheets?sheet", view: ".gx-sh", text: String(assets[0].name ?? assets[0].__primaryKey), filters: true },
		{
			name: "workbench",
			item: await post("boards", { name: "Watch board", cards: [{ id: "c1", type: "tracked_assets", pk: String(assets[0].__primaryKey), title: "x", stage: "intake", priority: 1, checks: [], assignee: "", created: now, log: [] }] }),
			app: "targetWorkbench?board",
			view: ".gx-wb",
			text: "Intake",
		},
		{ name: "logx", item: await post("shipments", { title: "Lisbon deliveries", stages: {} }), app: "logx?plan", view: ".gx-lx", text: "In transit" },
		{ name: "maverick", item: await post("detections", { title: "Apron review", images: {} }), app: "maverick?review", view: ".gx-mv", text: "reviewed" },
		{ name: "video", item: await post("clips", { title: "Apron camera", sourceId: `feed-${airports[0].__primaryKey}`, start: 0, end: 120, annotations: [{ id: "n1", t: 12, text: "Truck arrives" }] }), app: "fmv-player?clip", view: ".gx-vd", text: "Truck arrives" },
		{ name: "satellites", item: await post("simulations", { title: "Pass planner", filters: {}, speed: 1, layers: [], iss: true, pointSize: 2 }), app: "satellites?simulation", view: ".gx-sat", text: "Sensor Capabilities", allow: ["Add layer"] },
		{ name: "explorer", item: await post("explorations", { title: "Customer list", objectType: "customers", path: [], mode: "exploration" }), app: "objectExplorer?exploration", view: ".gx-explorer", text: "results" },
		{ name: "browser", item: await post("documents", { title: "Port memo", body: "Berth four is idle.", annotations: [] }), app: "browser?document", view: ".gx-br", text: "Berth four is idle." },
	];
	const browser = await chromium.launch({ headless: true });
	try {
		const signedIn = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await signedIn.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const outside = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		for (const { name, item, app, view, text, allow, filters } of cases) {
			const { link } = await call(`/gotham/api/public-links/${encodeURIComponent(item.id)}`, { method: "POST", body: "{}" }).then((r) => r.json());
			const viewer = await outside.newPage();
			const requests: string[] = [];
			viewer.on("request", (request) => requests.push(request.url()));
			expect((await viewer.goto(`${server.origin}${link.path}`))?.status()).toBe(200);
			await viewer.locator(".gx-shell.bp6-dark .gx-bar-public").waitFor();
			await viewer.locator(".gx-bar-public .gx-bar-shared", { hasText: "Shared" }).waitFor();
			await viewer.locator(`.gx-main ${view}`).waitFor();
			await viewer.locator(".gx-main").getByText(text).first().waitFor();
			await viewer.waitForTimeout(500);
			expect({ name, found: (await editControls(viewer)).filter((tag) => !filters || tag !== "input") }).toEqual({ name, found: [] });
			const shown = await viewer.evaluate((labels) => [...document.querySelectorAll<HTMLElement>("button, a, [role=button]")].map((el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim()).filter((label) => labels.includes(label)), moreEditLabels.filter((label) => !allow?.includes(label)));
			expect({ name, shown }).toEqual({ name, shown: [] });
			expect({ name, count: await signedInOnly(viewer) }).toEqual({ name, count: 0 });
			expect({ name, off: offSnapshot(requests, link.path) }).toEqual({ name, off: [] });
			const external = requests.map((raw) => new URL(raw)).filter((url) => url.origin !== server.origin && url.protocol.startsWith("http"));
			expect({ name, external: external.filter((url) => !tileHosts.test(url.hostname)).map((url) => url.hostname) }).toEqual({ name, external: [] });
			if (name === "gaia") {
				const data = await fetch(`${server.origin}${link.path}/data`).then((r) => r.json());
				const kept = new Set((data.ontology.objects as { __apiName: string }[]).map((o) => o.__apiName));
				expect(kept.has("tracked_assets") && kept.has("stores")).toBe(true);
			}
			if (!shots) {
				await viewer.close();
				continue;
			}
			await viewer.waitForLoadState("networkidle").catch(() => undefined);
			await viewer.waitForTimeout(1500);
			await viewer.screenshot({ path: join(shots, `${name}-public.png`) });
			const owner = await signedIn.newPage();
			await owner.goto(`${server.origin}/workspace/${app}=${encodeURIComponent(item.id)}`);
			await owner.locator(`.gx-main ${view}`).waitFor();
			await owner.locator(".gx-main").getByText(text).first().waitFor();
			await owner.waitForLoadState("networkidle").catch(() => undefined);
			await owner.waitForTimeout(1500);
			await owner.screenshot({ path: join(shots, `${name}-app.png`) });
			await owner.close();
			await viewer.close();
		}
	} finally {
		await browser.close();
	}
}, 300_000);
