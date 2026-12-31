import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";

const root = join(import.meta.dir, "../..");
let server: ReturnType<typeof Bun.serve>;
let browser: Browser;

beforeAll(async () => {
	const entry = join(root, "web/gotham/__file-titles-entry.tsx");
	const built = await Bun.build({
		entrypoints: [entry],
		target: "browser",
		format: "iife",
		minify: true,
		define: { "process.env.NODE_ENV": '"production"' },
		plugins: [{
			name: "file-titles-entry",
			setup(build) {
				build.onResolve({ filter: /__file-titles-entry\.tsx$/ }, () => ({ path: entry }));
				build.onLoad({ filter: /__file-titles-entry\.tsx$/ }, () => ({
					loader: "tsx",
					contents: `import { createRoot } from "react-dom/client";
import { FileBar } from "./files";
const params = new URLSearchParams(location.search);
const saved = params.get("saved") === "1";
const title = params.get("title") ?? "Detail review";
createRoot(document.getElementById("root")!).render(
	<div className="gx-shell bp6-dark">
		<header className="gx-bar">
			<FileBar
				file={saved ? { kind: "graphs", rid: "detail-graph", onRename: () => {} } : undefined}
				title={title}
				icon="graph"
			/>
		</header>
	</div>
);
`,
				}));
			},
		}],
	});
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing FileBar test bundle");
	const [blueprint, gotham] = await Promise.all([
		Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text(),
		Bun.file(join(root, "web/gotham/gotham.css")).text(),
	]);
	const deepPath = `/Home/${"Regional analysis/".repeat(12)}Detail review`;
	const longFolder = `Folder ${"W".repeat(80)}`;
	server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${gotham}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/compass/api/resources/detail-graph") return Response.json({ rid: "detail-graph", name: "Detail review", type: "otgraph-otgraph", namedAncestors: [] });
			if (path === "/compass/api/resources/ri.compass.main.folder.home") return Response.json({ rid: "ri.compass.main.folder.home", name: "Home", type: "folder", namedAncestors: [{ rid: "ri.compass.main.folder.0", name: "Foundry" }, { rid: "ri.compass.main.folder.home", name: "Home" }] });
			if (path === "/compass/api/folders/ri.compass.main.folder.home/children") return Response.json({ values: [{ rid: "folder-long", name: longFolder, type: "folder" }] });
			if (path === "/compass/api/search") return Response.json([{ result: { rid: "detail-graph", name: "Detail review", type: "otgraph-otgraph", path: deepPath } }]);
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	try {
		await browser?.close();
	} finally {
		server?.stop(true);
	}
}, 120_000);

test("discloses full names and truncated Compass paths in OpenDialog, FolderPicker and static FileBar titles", async () => {
	const page = await browser.newPage({ viewport: { width: 390, height: 600 } });
	try {
		const longTitle = `Regional overview ${"W".repeat(80)}`;
		await page.goto(`${server.url}?saved=0&title=${encodeURIComponent(longTitle)}`);
		const staticTitle = page.locator(".gx-bar-artifact .gx-artifact-title");
		await staticTitle.waitFor();
		expect(await staticTitle.getAttribute("title")).toBe(longTitle);

		await page.goto(`${server.url}?saved=1`);
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Open…", exact: true }).click();
		const openDialog = page.getByRole("dialog");
		const fileRow = openDialog.getByRole("menuitem", { name: /Detail review/ });
		await fileRow.waitFor();
		const openDetail = await fileRow.evaluate((item) => {
			const title = item.querySelector(".bp6-fill") as HTMLElement;
			const path = item.querySelector(".bp6-menu-item-label") as HTMLElement;
			return {
				titleAttr: title.getAttribute("title"),
				pathAttr: path.querySelector("span")?.getAttribute("title") ?? path.getAttribute("title"),
				pathScroll: path.scrollWidth,
				pathWidth: path.getBoundingClientRect().width,
			};
		});
		expect(openDetail.titleAttr).toBe("Detail review");
		expect(openDetail.pathScroll).toBeGreaterThan(openDetail.pathWidth);
		expect(openDetail.pathAttr).toBe(`/Home/${"Regional analysis/".repeat(12)}`.slice(0, -1));
		await page.keyboard.press("Escape");
		await openDialog.waitFor({ state: "detached" });

		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save to…", exact: true }).click();
		const picker = page.getByRole("dialog");
		const folderRow = picker.getByRole("menuitem", { name: /Folder W/ });
		await folderRow.waitFor();
		const folderTitle = await folderRow.locator(".bp6-fill").getAttribute("title");
		expect(folderTitle).toBe(`Folder ${"W".repeat(80)}`);
	} finally {
		await page.close();
	}
});
