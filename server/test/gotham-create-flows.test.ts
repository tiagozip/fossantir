import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Page } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
let browser: Awaited<ReturnType<typeof chromium.launch>>;

beforeAll(async () => {
	server = await startServer("r30_gotham_create_flows", { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "createadmin", FOSSANTIR_ADMIN_PASSWORD: "createadmin local password" });
	cookie = (await login(server.origin, "createadmin", "createadmin local password")).cookie;
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

const open = async (path: string) => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, extraHTTPHeaders: { cookie } });
	await page.goto(`${server.origin}${path}`);
	return page;
};

const create = async (kind: string, body: Record<string, unknown>) => {
	const response = await fetch(`${server.origin}/gotham/api/v1/${kind}`, { method: "POST", headers: { cookie, origin: server.origin, "content-type": "application/json" }, body: JSON.stringify(body) });
	expect(response.status).toBe(200);
	return (await response.json()) as { id: string };
};

const fileMenu = async (page: Page, item: string) => {
	await page.getByRole("button", { name: "File", exact: true }).click();
	await page.getByRole("menuitem", { name: item, exact: true }).click();
};

const titleFocused = async (page: Page, title: string) => {
	const input = page.locator(".gx-bar-artifact input[aria-label='Title']");
	await input.waitFor();
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Title");
	expect(await input.inputValue()).toBe(title);
};

const param = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);

test("New map from the File menu opens a fresh focused map and keeps history", async () => {
	const map = await create("maps", { title: "Patrol map" });
	const page = await open(`/workspace/gaiaHomeApp?map=${encodeURIComponent(map.id)}`);
	await page.locator(".gx-artifact-title").filter({ hasText: "Patrol map" }).waitFor();
	await fileMenu(page, "New map");
	await titleFocused(page, "Untitled map");
	expect(param(page, "map")).toBeNull();
	await page.keyboard.type("Harbor watch");
	await page.keyboard.press("Enter");
	await page.locator(".gx-artifact-title").filter({ hasText: "Harbor watch" }).waitFor();
	await page.goBack();
	await page.locator(".gx-artifact-title").filter({ hasText: "Patrol map" }).waitFor();
	expect(param(page, "map")).toBe(map.id);
	await page.goForward();
	await page.locator(".gx-artifact-title").filter({ hasText: "Untitled map" }).waitFor();
	expect(param(page, "map")).toBeNull();
	await page.close();
}, 240_000);

test("New map from Gaia home and from the home File menu opens a focused untitled map", async () => {
	const page = await open("/workspace/gaiaHomeApp?home=1");
	await page.getByRole("heading", { name: "Gaia home" }).waitFor();
	await page.getByRole("button", { name: "New map", exact: true }).click();
	await page.locator(".gx-map-area").waitFor();
	await titleFocused(page, "Untitled map");
	expect(param(page, "new")).toBeNull();
	expect(param(page, "home")).toBeNull();
	await page.goto(`${server.origin}/workspace/gaiaHomeApp?home=1`);
	await page.getByRole("heading", { name: "Gaia home" }).waitFor();
	await fileMenu(page, "New map");
	await page.locator(".gx-map-area").waitFor();
	await titleFocused(page, "Untitled map");
	await page.close();
}, 240_000);

test("Gaia keeps file actions in the File menu and shows layer actions and data sources", async () => {
	const page = await open("/workspace/gaiaHomeApp");
	await page.locator(".gx-map-area").waitFor();
	expect(await page.getByRole("tab", { name: "Tools" }).count()).toBe(0);
	await page.getByRole("button", { name: "Add layer", exact: true }).waitFor();
	await page.getByRole("button", { name: "Search for objects", exact: true }).click();
	await page.getByLabel("Search object type").waitFor();
	await page.getByRole("button", { name: "Close search" }).click();
	await page.getByRole("button", { name: "File", exact: true }).click();
	for (const item of ["New map", "Open…", "Save", "Save as new map", "Gaia home"]) await page.getByRole("menuitem", { name: item, exact: true }).waitFor();
	await page.keyboard.press("Escape");
	await page.getByRole("tab", { name: "Data sources" }).click();
	await page.getByRole("button", { name: "Data source for Airport", exact: true }).click();
	const menu = page.getByRole("menu", { name: "Data source for Airport" });
	await menu.getByText("airports", { exact: true }).first().waitFor();
	expect(await menu.getByRole("menuitem", { name: "Edit in Ontology Manager" }).getAttribute("href")).toBe("/workspace/ontology/object-type/airports/overview");
	expect(await menu.getByRole("menuitem", { name: "Open dataset" }).getAttribute("href")).toBe("/workspace/data-integration/dataset/preview/ri.foundry.main.dataset.airports/master");
	await page.close();
}, 240_000);

test("Graph offers Add objects on an empty canvas and data sources for each object type", async () => {
	const page = await open("/workspace/graph");
	await page.getByText("This graph is empty, add objects to get started.").waitFor();
	await page.getByRole("button", { name: "Add objects", exact: true }).first().click();
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Find objects to add");
	await fileMenu(page, "New graph");
	await titleFocused(page, "Untitled graph");
	await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "airports", pk: "AMS" }])));
	await page.reload();
	await page.locator(".gg-node").first().waitFor();
	await page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Layers", exact: true }).click();
	await page.getByRole("button", { name: "Data source for Airport", exact: true }).click();
	const menu = page.getByRole("menu", { name: "Data source for Airport" });
	expect(await menu.getByRole("menuitem", { name: "Edit in Ontology Manager" }).getAttribute("href")).toBe("/workspace/ontology/object-type/airports/overview");
	await page.close();
}, 240_000);

test("New dossier opens the new dossier with its title focused", async () => {
	const page = await open("/workspace/dossier");
	await page.getByRole("heading", { name: "Dossiers", exact: true }).first().waitFor();
	await page.getByRole("button", { name: "New dossier", exact: true }).first().click();
	await titleFocused(page, "Untitled dossier");
	expect(param(page, "dossier")).toBeTruthy();
	await page.close();
}, 240_000);

test("New deck opens the new deck with its title focused", async () => {
	const page = await open("/workspace/slidesHomeApp");
	await page.getByRole("button", { name: "New deck", exact: true }).first().click();
	await titleFocused(page, "Untitled deck");
	expect(param(page, "deck")).toBeTruthy();
	await page.getByRole("button", { name: "Add text slide", exact: true }).waitFor();
	await page.close();
}, 240_000);

test("New sheet creates a sheet for the open object type and focuses its title", async () => {
	const page = await open("/workspace/sheets");
	await page.getByRole("button", { name: "New sheet", exact: true }).click();
	await page.waitForFunction(() => new URL(location.href).searchParams.has("sheet"));
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Title");
	await page.close();
}, 240_000);

test("New board opens an empty board and Add card adds a selected card", async () => {
	const page = await open("/workspace/targetWorkbench");
	await page.locator(".gx-wb-toolbar").waitFor();
	await fileMenu(page, "New board");
	await titleFocused(page, "Untitled board");
	expect(param(page, "board")).toBeTruthy();
	await page.getByText("No cards", { exact: true }).waitFor();
	await page.locator(".gx-wb-body").getByRole("button", { name: "Add card", exact: true }).click();
	const search = page.getByPlaceholder("Search objects to add");
	await search.fill("Amsterdam");
	await page.getByRole("option").first().click();
	await page.locator("[data-card-id][aria-pressed='true']").first().waitFor();
	await page.close();
}, 240_000);

test("New room asks for the room name first and opens the room", async () => {
	const page = await open("/workspace/operation");
	await page.locator(".gx-wr, .gx-wr-head, .bp6-non-ideal-state").first().waitFor();
	await fileMenu(page, "New room");
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Room title");
	await page.keyboard.type("Port incident");
	await page.getByRole("button", { name: "Create room", exact: true }).click();
	await page.getByText("Port incident").first().waitFor();
	await page.getByRole("dialog").waitFor({ state: "detached" });
	await page.close();
}, 240_000);

test("New channel focuses the channel name field", async () => {
	const page = await open("/workspace/gothamChatApp");
	await page.locator(".gx-ch-main").waitFor();
	await fileMenu(page, "New channel");
	await page.waitForFunction(() => document.activeElement?.closest(".gx-ch-new") !== null && document.activeElement?.tagName === "INPUT");
	await page.close();
}, 240_000);
