import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
const usage = "usage: bun scripts/gotham/chat-favorites-diff.ts reference.png output-dir";
const crop = { x: 0, y: 141, width: 200, height: 20 };
const [referencePath, outputDir] = process.argv.slice(2);
if (referencePath === "--help") {
	console.log(usage);
	process.exit(0);
}
if (!referencePath || !outputDir) throw new Error(usage);
const [{ default: pixelmatch }, { PNG }, { chromium }] = await Promise.all([import("pixelmatch"), import("pngjs"), import("playwright")]).catch(() => {
	throw new Error("Install comparison tools with bun add --no-save pixelmatch pngjs playwright");
});
const root = join(import.meta.dir, "../..");
const source = PNG.sync.read(Buffer.from(await Bun.file(referencePath).bytes()));
const reference = new PNG(crop);
if (source.width === 1203 && source.height === 616) {
	PNG.bitblt(source, reference, crop.x, crop.y, crop.width, crop.height, 0, 0);
} else if (source.width === crop.width && source.height === crop.height) {
	PNG.bitblt(source, reference, 0, 0, crop.width, crop.height, 0, 0);
} else {
	throw new Error("reference must be the native 200x20 Favorites heading crop or 1203x616 Multi-view figure");
}
await mkdir(outputDir, { recursive: true });
const outputs = ["render.png", "diff.png", "result.json"].map((name) => join(outputDir, name));
const writeNew = (path: string, data: Uint8Array | string) => writeFile(path, data, { flag: "wx" });
for (const output of outputs) {
	const exists = await lstat(output).catch((error) => {
		if (error.code !== "ENOENT") throw error;
		return undefined;
	});
	if (exists) throw new Error(`refusing to overwrite ${output}`);
}
const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
if (!built.success) throw new Error("build failed");
const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
const own = await built.outputs.find((output) => output.path.endsWith(".css"))?.text();
if (!js || !own) throw new Error("bundle output missing");
const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
const fonts = `@font-face{font-family:source-sans-pro;font-weight:400;src:url(/font400) format("woff2")}@font-face{font-family:source-sans-pro;font-weight:600;src:url(/font600) format("woff2")}@font-face{font-family:source-sans-pro;font-weight:700;src:url(/font700) format("woff2")}`;
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1604, height: 822 }, deviceScaleFactor: 0.75 });
	await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
	await page.route("**/*", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script>' });
		if (path === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
		if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: fonts + blueprint + own });
		if (path === "/font400") return route.fulfill({ contentType: "font/woff2", path: join(root, "bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2") });
		if (path === "/font600") return route.fulfill({ contentType: "font/woff2", path: join(root, "bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2") });
		if (path === "/font700") return route.fulfill({ contentType: "font/woff2", path: join(root, "bundles/frontend/9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885.woff2") });
		if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: ["General", "Operations", "Review"].map((name) => ({ id: name.toLowerCase(), name, kind: "channel" })) } });
		if (path === "/gotham/api/v1/messages") return route.fulfill({ json: { data: [{ id: "note", channel: "general", text: "Review", author: "alex", createdAt: "2025-01-01T00:00:00Z" }] } });
		if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "alex", displayName: "Alex", initials: "AX" } });
		if (path === "/gotham/api/users/me/prefs") return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {}, channelFavorites: ["general"] } });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://localhost:8931/workspace/gothamChatApp");
	await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
	await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
	await page.getByText("Displaying 3 channels", { exact: true }).waitFor();
	await page.locator(".bp6-popover-content").waitFor({ state: "hidden" });
	const heading = page.locator(".gx-ch-favorites .gx-ch-section-head");
	await heading.waitFor();
	const loaded = await page.evaluate(async () => {
		const faces = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)));
		return faces.every((matches) => matches.some((face) => face.status === "loaded"));
	});
	if (!loaded) throw new Error("source-sans-pro font faces did not load");
	const screenshot = await page.screenshot();
	const local = PNG.sync.read(screenshot);
	const rendered = new PNG({ width: reference.width, height: reference.height });
	if (local.width < crop.x + crop.width || local.height < crop.y + crop.height) throw new Error("render is smaller than registered reference crop");
	PNG.bitblt(local, rendered, crop.x, crop.y, crop.width, crop.height, 0, 0);
	const diff = new PNG({ width: 200, height: 20 });
	const changed = pixelmatch(reference.data, rendered.data, diff.data, 200, 20, { threshold: 0.1 });
	const segments = ([["sidebar", 0, 196], ["seamAndRoom", 196, 4]] as const).map(([name, x, width]) => {
		const a = new PNG({ width, height: crop.height });
		const b = new PNG({ width, height: crop.height });
		PNG.bitblt(reference, a, x, 0, width, crop.height, 0, 0);
		PNG.bitblt(rendered, b, x, 0, width, crop.height, 0, 0);
		const changed = pixelmatch(a.data, b.data, null, width, crop.height, { threshold: 0.1 });
		return { name, x, width, height: crop.height, changed, percent: 100 * changed / (width * crop.height) };
	});
	await writeNew(outputs[0], PNG.sync.write(rendered));
	await writeNew(outputs[1], PNG.sync.write(diff));
	await writeNew(outputs[2], `${JSON.stringify({ width: 200, height: 20, changed, percent: changed / 40, segments }, null, 2)}\n`);
	console.log(`${(changed / 40).toFixed(2)}%`);
} finally {
	await browser.close();
}
