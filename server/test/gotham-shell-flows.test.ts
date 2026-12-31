import { expect, test } from "bun:test";
import { canRetitleStar, enabledApps, isPlainClick, isSearchShortcut, leavesGotham, namedGrants, openHref, readStars, recentItems, retitleStar, searchHref, toggleStar } from "../../web/gotham/shell-logic";

const key = (over: Partial<Parameters<typeof isSearchShortcut>[0]>) => ({ key: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over });

test("ctrl space is the search shortcut and nothing else is", () => {
	expect(isSearchShortcut(key({ ctrlKey: true, code: "Space", key: " " }))).toBe(true);
	expect(isSearchShortcut(key({ ctrlKey: true, key: " " }))).toBe(true);
	expect(isSearchShortcut(key({ key: " " }))).toBe(false);
	expect(isSearchShortcut(key({ ctrlKey: true, shiftKey: true, key: " " }))).toBe(false);
	expect(isSearchShortcut(key({ ctrlKey: true, metaKey: true, key: " " }))).toBe(false);
	expect(isSearchShortcut(key({ ctrlKey: true, key: "k" }))).toBe(false);
	expect(isSearchShortcut(key({ ctrlKey: true, code: "Space", key: " ", isComposing: true }))).toBe(false);
	expect(isSearchShortcut(key({ ctrlKey: true, code: "Space", key: " ", keyCode: 229 }))).toBe(false);
});

test("only a plain left click is handled in place", () => {
	const click = { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
	expect(isPlainClick(click)).toBe(true);
	expect(isPlainClick({ ...click, ctrlKey: true })).toBe(false);
	expect(isPlainClick({ ...click, metaKey: true })).toBe(false);
	expect(isPlainClick({ ...click, shiftKey: true })).toBe(false);
	expect(isPlainClick({ ...click, button: 1 })).toBe(false);
});

test("search goes to object explorer and drops an empty query", () => {
	expect(searchHref("  ")).toBe("/workspace/objectExplorer");
	expect(searchHref(" flight 12&x ")).toBe("/workspace/objectExplorer?q=flight%2012%26x");
});

test("recent items open the saved file by rid and sort newest first", () => {
	const items = recentItems({
		maps: [{ id: "ri.gotham-artifact.0-0.gaia-map.a", title: "Harbor", updatedAt: "2026-01-02T00:00:00Z" }],
		boards: [{ id: "ri.gotham-artifact.0-0.workbench-board.b", name: "Intake", updatedAt: "2026-01-03T00:00:00Z" }],
		graphs: [{ id: "ri.gotham-artifact.0-0.otgraph-otgraph.c", updatedAt: "2026-01-01T00:00:00Z" }],
		sources: [{ id: "ri.gotham-artifact.0-0.gotham-live-source.d", title: "Feed", updatedAt: "2026-02-01T00:00:00Z" }],
	});
	expect(items.map((i) => i.title)).toEqual(["Intake", "Harbor", "Untitled graph"]);
	expect(items[0].href).toBe("/workspace/targetWorkbench?board=ri.gotham-artifact.0-0.workbench-board.b");
	expect(openHref("maps", "x y")).toBe("/workspace/gaiaHomeApp?map=x%20y");
	expect(recentItems({ maps: Array.from({ length: 12 }, (_, i) => ({ id: String(i), updatedAt: `2026-01-${10 + i}` })) })).toHaveLength(8);
});

test("share lists each principal once and skips grants with no id", () => {
	const named = namedGrants([
		{ role: "compass:manage", principal: { type: "USER", id: "u1" } },
		{ role: "compass:view", principal: { type: "USER", id: "u1" } },
		{ role: "compass:edit", principal: { type: "GROUP", id: "g1" } },
		{ role: "compass:view", principal: { type: "EVERYONE", id: "ignored" } },
		{ role: "compass:view", principal: { type: "USER" } },
		{ role: "compass:view" },
	]);
	expect(named.map((g) => `${g.principal?.type}:${g.role}`)).toEqual(["USER:compass:view", "GROUP:compass:edit", "EVERYONE:compass:view"]);
});

test("favorites keep a title, read old string entries and toggle by href", () => {
	expect(readStars(["/workspace/graph", "", 4, { href: "javascript:alert(1)", title: "x" }, { href: "/workspace/dossier?dossier=a", title: "Plan", app: "dossier" }])).toEqual([
		{ href: "/workspace/graph", title: "/workspace/graph" },
		{ href: "/workspace/dossier?dossier=a", title: "Plan", app: "dossier" },
	]);
	expect(readStars(undefined)).toEqual([]);
	const added = toggleStar([], { href: "/workspace/graph", title: "Graph", app: "graph" });
	expect(added).toHaveLength(1);
	expect(toggleStar(added, { href: "/workspace/graph", title: "Renamed" })).toEqual([]);
});

test("favorites saved before workspace routes open the same app, query and tab", () => {
	const chat = "/workspace/gothamChatApp?channel=night%20shift#messages";
	const stars = readStars(["/gotham/chat?channel=night%20shift#messages", { href: "/gotham/workbench?board=b", title: "Intake", app: "workbench" }]);
	expect(stars).toEqual([{ href: chat, title: chat }, { href: "/workspace/targetWorkbench?board=b", title: "Intake", app: "workbench" }]);
	expect(toggleStar(stars, { href: chat, title: "Chat" })).toEqual([stars[1]]);
	expect(readStars(["/gotham/chat", { href: "/workspace/gothamChatApp", title: "Chat" }])).toEqual([{ href: "/workspace/gothamChatApp", title: "Chat" }]);
});

test("menus only offer apps that are turned on", () => {
	const apps = [{ id: "gaia" }, { id: "video" }, { id: "settings" }, { id: "graph" }];
	expect(enabledApps(apps).map((a) => a.id)).toEqual(["gaia", "video", "graph"]);
	expect(enabledApps(apps, { apps: { video: { enabled: false }, graph: { enabled: true } } }).map((a) => a.id)).toEqual(["gaia", "graph"]);
});

test("links to foundry routes skip in-place navigation", () => {
	expect(leavesGotham("/workspace/compass?foundry=1")).toBe(true);
	expect(leavesGotham("/workspace/compass")).toBe(true);
	expect(leavesGotham("/workspace/compass/home")).toBe(true);
	expect(leavesGotham("/workspace/control-panel/organization")).toBe(true);
	expect(leavesGotham("/workspace/functions")).toBe(true);
	expect(leavesGotham("/workspace/ontology")).toBe(true);
	expect(leavesGotham("/workspace/ontology/object-type/flights")).toBe(true);
	expect(leavesGotham("/workspace/objectExplorer")).toBe(false);
	expect(leavesGotham("/workspace/graph")).toBe(false);
	expect(leavesGotham("/workspace/compass-extra")).toBe(false);
	expect(leavesGotham("/workspace/ontology-extra")).toBe(false);
	expect(leavesGotham("/workspace/functions-extra")).toBe(false);
});

test("a favorite picks up a later rename but ignores other pages and empty titles", () => {
	const stars = [{ href: "/workspace/graph?graph=a", title: "Old name", app: "graph" }];
	expect(retitleStar(stars, "/workspace/graph?graph=a", "New name")).toEqual([{ href: "/workspace/graph?graph=a", title: "New name", app: "graph" }]);
	expect(retitleStar(stars, "/workspace/graph?graph=a", "Old name")).toBe(stars);
	expect(retitleStar(stars, "/workspace/graph?graph=b", "Other")).toBe(stars);
	expect(retitleStar(stars, "/workspace/graph?graph=a", "")).toBe(stars);
	expect(canRetitleStar({ id: "graph", name: "Graph" }, "/workspace/graph?graph=a", "", undefined)).toBe(false);
	expect(canRetitleStar({ id: "graph", name: "Graph" }, "/workspace/graph?graph=a", "Untitled graph", undefined)).toBe(false);
	expect(canRetitleStar({ id: "graph", name: "Graph" }, "/workspace/graph?graph=a", "Harbor", "b")).toBe(false);
	expect(canRetitleStar({ id: "graph", name: "Graph" }, "/workspace/graph?graph=a", "Harbor", "a")).toBe(true);
	expect(canRetitleStar({ id: "dossier", name: "Dossier" }, "/workspace/dossier?object=inv_people%2Fp1", "Dossier", undefined)).toBe(false);
	expect(canRetitleStar({ id: "dossier", name: "Dossier" }, "/workspace/dossier?object=inv_people%2Fp1", "Alice Morgan", undefined)).toBe(true);
	expect(canRetitleStar({ id: "chat", name: "Chat" }, "/workspace/gothamChatApp?channel=ops", "Chat", undefined)).toBe(false);
	expect(canRetitleStar({ id: "chat", name: "Chat" }, "/workspace/gothamChatApp", "Chat", undefined)).toBe(true);
	expect(canRetitleStar({ id: "sheets", name: "Sheets" }, "/workspace/gaiaHomeApp#/?tab=sheets", "Sheets", undefined)).toBe(true);
});
