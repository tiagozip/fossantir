import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { assertNativeReferenceSize, assertRegionInside, chatDetailRegions, type DetailRegion } from "./chat-detail-regions";

type PngImage = { width: number; height: number; data: Buffer };
type ImageTools = {
	PNG: {
		new (options: { width: number; height: number }): PngImage;
		bitblt(source: PngImage, target: PngImage, sx: number, sy: number, width: number, height: number, tx: number, ty: number): void;
		sync: { read(data: Buffer): PngImage; write(image: PngImage): Buffer };
	};
	pixelmatch: (a: Buffer, b: Buffer, diff: Buffer, width: number, height: number, options: { threshold: number }) => number;
};

export const loadDetailTools = (): ImageTools => {
	try {
		const pixelmatch = import.meta.require("pixelmatch");
		const { PNG } = import.meta.require("pngjs");
		return { PNG, pixelmatch: pixelmatch.default ?? pixelmatch };
	} catch {
		throw new Error("Install optional Chat detail comparison packages with: bun add --no-save pixelmatch pngjs");
	}
};

const readPng = (path: string, tools: ImageTools) => tools.PNG.sync.read(readFileSync(path));

const crop = (source: PngImage, region: DetailRegion, tools: ImageTools) => {
	assertRegionInside(region, source);
	const output = new tools.PNG({ width: region.width, height: region.height });
	tools.PNG.bitblt(source, output, region.x, region.y, region.width, region.height, 0, 0);
	return output;
};

export const detailFontFaces = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
] as const;

const renderFixture = async (region: DetailRegion, tools: ImageTools) => {
	const { chromium } = await import("playwright").catch(() => {
		throw new Error("Install the optional Chat browser fixture with: bun add --no-save playwright && bunx playwright install chromium");
	});
	const root = join(import.meta.dir, "../..");
	const build = await Bun.build({
		entrypoints: [join(root, "web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	const script = build.outputs.find((item) => item.path.endsWith(".js"));
	const styles = build.outputs.find((item) => item.path.endsWith(".css"));
	if (!script || !styles) throw new Error("Missing Gotham build artifacts");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const font = (await Promise.all(detailFontFaces.map(async ([weight, hash]) => {
		const bytes = Buffer.from(await Bun.file(join(root, `bundles/frontend/${hash}.woff2`)).arrayBuffer()).toString("base64");
		return `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(data:font/woff2;base64,${bytes}) format("woff2")}`;
	}))).join("\n");
	const room = {
		id: "general",
		name: "Private Update Channel",
		topic: "Private Update Channel",
		kind: "channel",
		private: true,
		members: ["alex"],
	};
	const message = {
		id: "note",
		channel: room.id,
		author: "alex",
		text: "Can someone please take a look at this and import it later?",
		createdAt: "2025-06-01T10:00:00Z",
		files: [{ id: "file", name: "Checkpoint Locations.csv", type: "text/csv", size: 704 }],
	};
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1094, height: 667 } });
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("http://localhost:8929/**", async (route) => {
			const { pathname } = new URL(route.request().url());
			if (pathname === "/workspace/gothamChatApp")
				return route.fulfill({
					contentType: "text/html",
					body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>',
				});
			if (pathname === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: await script.text() });
			if (pathname === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${font}\n${blueprint}\n${await styles.text()}` });
			if (pathname === "/gotham/api/v1/channels") {
				const publicRoom = { id: "public", name: "Public Update Channel", kind: "channel", private: false };
				return route.fulfill({ json: { data: region.name === "channel-row" ? [publicRoom, room] : [room] } });
			}
			if (pathname === "/gotham/api/v1/messages") return route.fulfill({ json: { data: [message] } });
			if (pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "alex", displayName: "Alex", initials: "AX" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`http://localhost:8929/workspace/gothamChatApp?channel=${room.id}`);
		await page.locator(".gx-ch-msg").first().waitFor();
		const fontsLoaded = await page.evaluate(async () => {
			const faces = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 13px source-sans-pro`)));
			return faces.every((loaded) => loaded.length > 0 && loaded.every((face) => face.status === "loaded"));
		});
		if (!fontsLoaded) throw new Error("source-sans-pro font faces did not load");
		if (region.name === "body" || region.name === "transcript") await page.locator(".gx-ch-msg").first().hover();
		if (region.name === "channel-row") {
			const row = page.locator(".gx-ch-row").filter({ hasText: "Public Update Channel" });
			await row.waitFor();
			if (await row.getAttribute("aria-current")) throw new Error("Public channel comparison requires an idle row");
		}
		return tools.PNG.sync.read(Buffer.from(await page.screenshot()));
	} finally {
		await browser.close();
	}
};

export const compareDetailPngs = (reference: PngImage, candidate: PngImage, region: DetailRegion, threshold = 0.1, tools = loadDetailTools()) => {
	const a = crop(reference, region, tools);
	const b = crop(candidate, region, tools);
	const diff = new tools.PNG({ width: region.width, height: region.height });
	const side = new tools.PNG({ width: region.width * 2, height: region.height });
	const overlay = new tools.PNG({ width: region.width, height: region.height });
	const mismatches = tools.pixelmatch(a.data, b.data, diff.data, region.width, region.height, { threshold });
	tools.PNG.bitblt(a, side, 0, 0, region.width, region.height, 0, 0);
	tools.PNG.bitblt(b, side, 0, 0, region.width, region.height, region.width, 0);
	for (let i = 0; i < overlay.data.length; i++) overlay.data[i] = Math.round((a.data[i] + b.data[i]) / 2);
	const total = region.width * region.height;
	return { region, mismatches, total, percent: (100 * mismatches) / total, diff, side, overlay };
};

export const assertOutputSafe = (referencePath: string, outDir: string, regions: DetailRegion[]) => {
	const refReal = realpathSync(resolve(referencePath));
	const outAbs = resolve(outDir);
	const refStat = statSync(refReal);
	const files = [...regions.flatMap((r) => [`${r.name}-diff.png`, `${r.name}-side.png`, `${r.name}-overlay.png`]), "summary.json"];
	for (const name of files) {
		const target = join(outAbs, name);
		if (target === refReal) throw new Error(`Refusing to overwrite reference image: ${target}`);
		if (!lstatSync(target, { throwIfNoEntry: false })) continue;
		const existing = existsSync(target) ? statSync(realpathSync(target)) : undefined;
		if (existing && existing.ino === refStat.ino && existing.dev === refStat.dev) throw new Error(`Refusing to overwrite reference image: ${target}`);
		throw new Error(`Refusing to overwrite existing output: ${target}`);
	}
	if (existsSync(outAbs) && dirname(refReal) === realpathSync(outAbs)) throw new Error(`Output directory must not contain reference image: ${outDir}`);
};

export const writeDetailOutputs = (files: { path: string; data: Buffer | string }[]) => {
	const created: { path: string; ino: number; dev: number }[] = [];
	try {
		for (const file of files) {
			const fd = openSync(file.path, "wx");
			try {
				const { ino, dev } = fstatSync(fd);
				created.push({ path: file.path, ino, dev });
				writeFileSync(fd, file.data);
			} finally {
				closeSync(fd);
			}
		}
	} catch (error) {
		for (const file of created.reverse()) {
			const current = lstatSync(file.path, { throwIfNoEntry: false });
			if (current?.ino === file.ino && current.dev === file.dev) rmSync(file.path, { force: true });
		}
		throw error;
	}
};

if (import.meta.main) {
	const { values } = parseArgs({
		args: Bun.argv.slice(2),
		options: {
			reference: { type: "string" },
			out: { type: "string" },
			region: { type: "string" },
		},
	});
	if (!values.reference || !values.out) throw new Error("Pass --reference <png> and --out <dir>");
	const selected = values.region ? chatDetailRegions.filter((r) => r.name === values.region) : chatDetailRegions;
	if (!selected.length) throw new Error(`Unknown region: ${values.region}`);
	assertOutputSafe(values.reference, values.out, selected);
	const tools = loadDetailTools();
	const reference = readPng(values.reference, tools);
	assertNativeReferenceSize(reference);
	for (const region of selected) assertRegionInside(region, reference);
	mkdirSync(values.out, { recursive: true });
	const summary = [];
	const outputs: { path: string; data: Buffer | string }[] = [];
	for (const region of selected) {
		const rendered = await renderFixture(region, tools);
		const result = compareDetailPngs(reference, rendered, region, 0.1, tools);
		outputs.push(
			{ path: join(values.out, `${region.name}-diff.png`), data: tools.PNG.sync.write(result.diff) },
			{ path: join(values.out, `${region.name}-side.png`), data: tools.PNG.sync.write(result.side) },
			{ path: join(values.out, `${region.name}-overlay.png`), data: tools.PNG.sync.write(result.overlay) },
		);
		summary.push({ name: region.name, mismatches: result.mismatches, total: result.total, percent: Number(result.percent.toFixed(2)) });
	}
	outputs.push({ path: join(values.out, "summary.json"), data: JSON.stringify(summary, null, 2) });
	writeDetailOutputs(outputs);
	console.log(JSON.stringify(summary, null, 2));
}
