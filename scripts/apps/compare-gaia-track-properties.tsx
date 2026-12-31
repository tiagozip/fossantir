import { execFileSync } from "node:child_process";
import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { TrackCard } from "../../web/gotham/gaia-panels";

const path = process.argv[2];
const baselineRef = process.argv[3] ?? "80525a45";
const outputDir = process.argv[4];
if (!path) throw new Error("Usage: bun scripts/apps/compare-gaia-track-properties.tsx <local-map-overview.png> [baseline-commit] [output-directory]");
if (!/^[a-f0-9]{7,40}$/i.test(baselineRef)) throw new Error("Baseline must be a git commit hash of 7 to 40 hexadecimal characters.");
if (!(await Bun.file(path).exists())) throw new Error(`Reference PNG does not exist: ${path}`);
const artifactNames = ["reference.png", "baseline.png", "baseline-diff.png", "current.png", "current-diff.png"];
if (outputDir) {
	for (const name of artifactNames) {
		const file = resolve(outputDir, name);
		const existing = await lstat(file).catch((error) => {
			if (error.code === "ENOENT") return undefined;
			throw error;
		});
		if (existing) throw new Error(`Comparison output already exists: ${file}`);
	}
}
const [{ default: pixelmatch }, { PNG }, { chromium }] = await Promise.all([import("pixelmatch"), import("pngjs"), import("playwright")]).catch(() => {
	throw new Error("Comparison requires optional packages. Install with bun add --no-save pixelmatch pngjs playwright and run bunx playwright install chromium.");
});
const reference = PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()));
if (reference.width !== 3328 || reference.height !== 1584) throw new Error("Unexpected Map overview dimensions");
const crop = new PNG({ width: 650, height: 200 });
PNG.bitblt(reference, crop, 2662, 377, crop.width, crop.height, 0, 0);
const artifacts = new Map<string, Buffer>();
if (outputDir) artifacts.set("reference.png", PNG.sync.write(crop));
const root = resolve(import.meta.dir, "../..");
const stylesheet = "web/gotham/gaia-track-card.css";
const baseline = (() => {
	try {
		return execFileSync("git", ["show", `${baselineRef}:${stylesheet}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	} catch {
		throw new Error(`Baseline ${baselineRef} does not contain ${stylesheet}. Supply a reachable baseline commit as the second argument.`);
	}
})();
const current = await Bun.file(resolve(root, stylesheet)).text();
const font = await Bun.file(resolve(root, "bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2")).arrayBuffer();
const properties = [
	{ label: "Airport", value: "SEA" },
	{ label: "Airport Id", value: "14747" },
	{ label: "Airport Start Date", value: "Fri, Jul 1, 2011, 5:00:00 AM PDT" },
	{ label: "Airport State Code", value: "WA" },
];
const html = renderToStaticMarkup(<TrackCard name="Seattle" type="Airport" properties={properties} />);
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 325, height: 100 }, deviceScaleFactor: 2 });
	for (const [name, css] of [["baseline", baseline], ["current", current]]) {
		await page.setContent(`<style>@font-face{font-family:source-sans-pro;src:url(data:font/woff2;base64,${Buffer.from(font).toString("base64")})}html,body{margin:0;background:#383e47;font-family:source-sans-pro}${css}.gx-track-card{width:325px;min-height:100px;box-sizing:border-box;padding:0;border:0;border-radius:0}.gx-track-card-heading,.gx-track-card-updated{display:none}.gx-track-card-properties{margin:0}</style>${html}`);
		await page.evaluate(() => document.fonts.ready);
		const local = PNG.sync.read(await page.screenshot());
		const diff = new PNG({ width: crop.width, height: crop.height });
		const count = pixelmatch(crop.data, local.data, outputDir ? diff.data : null, crop.width, crop.height, { threshold: 0.1 });
		if (outputDir) {
			artifacts.set(`${name}.png`, PNG.sync.write(local));
			artifacts.set(`${name}-diff.png`, PNG.sync.write(diff));
		}
		console.log(`${name}: ${count}/${crop.width * crop.height} (${((100 * count) / (crop.width * crop.height)).toFixed(2)}%)`);
	}
} finally {
	await browser.close();
}
if (outputDir) {
	await mkdir(outputDir, { recursive: true });
	const created: { path: string; dev: number; ino: number }[] = [];
	try {
		for (const name of artifactNames) {
			const file = resolve(outputDir, name);
			const handle = await open(file, "wx");
			try {
				const identity = await handle.stat();
				created.push({ path: file, dev: identity.dev, ino: identity.ino });
				await handle.writeFile(artifacts.get(name) as Buffer);
			} finally {
				await handle.close();
			}
		}
	} catch (error) {
		for (const file of created) {
			const current = await lstat(file.path).catch(() => undefined);
			if (current?.dev === file.dev && current.ino === file.ino) await unlink(file.path).catch(() => {});
		}
		throw error;
	}
}
