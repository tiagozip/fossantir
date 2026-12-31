import { lstat, mkdir, open, rm } from "node:fs/promises";
import { resolve } from "node:path";

const regions = {
	bar: { x: 0, y: 0, width: 1203, height: 24 },
	"bar-native": { x: 0, y: 0, width: 1203, height: 24 },
	search: { x: 1108, y: 0, width: 95, height: 24 },
	"graph-alternate": { x: 0, y: 0, width: 1143, height: 19 },
	"graph-native": { x: 0, y: 14, width: 1157, height: 24 },
	"graph-scaled": { x: 0, y: 14, width: 1157, height: 24 },
	"gaia-video": { x: 0, y: 0, width: 1920, height: 32 },
	"explorer-native": { x: 0, y: 13, width: 1161, height: 26 },
	"fill-native": { x: 768, y: 0, width: 210, height: 24 },
} as const;

const loadImageTools = async () => {
	try {
		const [{ default: pixelmatch }, { PNG }] = await Promise.all([import("pixelmatch"), import("pngjs")]);
		return { pixelmatch, PNG };
	} catch {
		throw new Error("install optional comparison dependencies with: bun add --no-save pixelmatch pngjs");
	}
};

export const writeFrameOutputs = async (targets: string[], files: Uint8Array[], afterCreate?: (index: number) => Promise<void>) => {
	const created: { path: string; dev: number; ino: number }[] = [];
	try {
		for (const [index, target] of targets.entries()) {
			const handle = await open(target, "wx");
			try {
				const { dev, ino } = await handle.stat();
				created.push({ path: target, dev, ino });
				await handle.writeFile(files[index]);
			} finally {
				await handle.close();
			}
			await afterCreate?.(index);
		}
	} catch (error) {
		for (const entry of created) {
			try {
				const current = await lstat(entry.path);
				if (current.dev === entry.dev && current.ino === entry.ino) await rm(entry.path, { force: true });
			} catch {}
		}
		throw error;
	}
};

if (import.meta.main) {
	const [referencePath, localPath, output, selected = "bar", inspect, ...extra] = Bun.argv.slice(2);
	if (!referencePath || !localPath || !output || !Object.hasOwn(regions, selected) || (inspect !== undefined && inspect !== "--inspect") || extra.length) throw new Error("Usage: bun scripts/apps/shell-frame-diff.ts reference.png local.png /tmp/output bar|bar-native|search|graph-alternate|graph-native|graph-scaled|explorer-native|gaia-video|fill-native [--inspect]");
	const { pixelmatch, PNG } = await loadImageTools();
	const [reference, local] = await Promise.all([referencePath, localPath].map(async (path) => PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()))));
	if (selected === "graph-alternate") {
		if (reference.width !== 1143 || reference.height !== 691 || local.width !== 1143 || local.height !== 691) throw new Error("Expected G-Cloud14 Graph image 101 and a native local viewport, both 1143x691");
	} else if (selected === "graph-native" || selected === "graph-scaled") {
		const localHeight = selected === "graph-native" ? 648 : 24;
		if (reference.width !== 1157 || reference.height !== 648 || local.width !== 1157 || local.height !== localHeight) throw new Error(`Expected G-Cloud14 Graph image 99 at 1157x648 and local image at 1157x${localHeight}`);
	} else if (selected === "gaia-video") {
		if (reference.width !== 1920 || reference.height !== 1080 || local.width !== 1920 || local.height !== 1080) throw new Error("Expected a native Gaia video frame and local viewport, both 1920x1080");
	} else if (selected === "explorer-native") {
		if (reference.width !== 1161 || reference.height !== 653 || local.width !== 1161 || local.height !== 653) throw new Error("Expected G-Cloud14 Object Explorer image 84 and a native local viewport, both 1161x653");
	} else if (selected === "bar-native") {
		if (reference.width !== 1203 || reference.height !== 616 || local.width !== 1203 || local.height !== 616) throw new Error("Expected G-Cloud15 1203x616 reference and a native 1203x616 local viewport");
	} else if (reference.width !== 1203 || reference.height !== 616 || local.width !== 1203 || local.height !== 24) throw new Error("Expected G-Cloud15 1203x616 reference and a 1604x32 local bar Lanczos-scaled to 1203x24");
	const region = regions[selected as keyof typeof regions];
	const expected = new PNG({ width: region.width, height: region.height });
	const actual = new PNG({ width: region.width, height: region.height });
	PNG.bitblt(reference, expected, region.x, region.y, region.width, region.height, 0, 0);
	PNG.bitblt(local, actual, region.x, 0, region.width, region.height, 0, 0);
	const diff = new PNG({ width: region.width, height: region.height });
	const pixels = pixelmatch(expected.data, actual.data, diff.data, region.width, region.height, { threshold: 0.1 });
	const files = [PNG.sync.write(expected), PNG.sync.write(actual), PNG.sync.write(diff)];
	const suffixes = ["reference", "local", "diff"];
	if (inspect) {
		const side = new PNG({ width: region.width * 2, height: region.height });
		PNG.bitblt(expected, side, 0, 0, region.width, region.height, 0, 0);
		PNG.bitblt(actual, side, 0, 0, region.width, region.height, region.width, 0);
		const overlay = new PNG({ width: region.width, height: region.height });
		for (let i = 0; i < overlay.data.length; i++) overlay.data[i] = Math.round((expected.data[i] + actual.data[i]) / 2);
		suffixes.push("side", "overlay");
		files.push(PNG.sync.write(side), PNG.sync.write(overlay));
	}
	const targets = suffixes.map((suffix) => resolve(output, `${selected}-${suffix}.png`));

	const existing = await Promise.all(targets.map(async (path) => {
		try {
			await lstat(path);
			return true;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
			throw error;
		}
	}));
	if (existing.some(Boolean) || targets.some((path) => [resolve(referencePath), resolve(localPath)].includes(path))) throw new Error("Output already exists or overlaps an input image");
	await mkdir(output, { recursive: true });
	await writeFrameOutputs(targets, files);
	console.log(JSON.stringify({ region: selected, threshold: 0.1, rect: region, pixels, percent: Number((pixels * 100 / (region.width * region.height)).toFixed(4)) }, null, 2));
}

export { regions };
