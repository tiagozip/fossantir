export const gaiaFrameCrops = {
	full: [0, 0, 1920, 1080],
	appBar: [0, 0, 1920, 32],
	appBarFlat: [700, 0, 700, 31],
	appBarMapRule: [0, 31, 1920, 2],
	leftTabs: [0, 32, 328, 42],
	leftSearchTreeFill: [8, 120, 312, 6],
	leftSearch: [0, 74, 328, 46],
	leftPane: [0, 32, 328, 1022],
	basemapFooter: [0, 1000, 328, 54],
	floatingTools: [328, 32, 72, 85],
	drawingTools: [328, 820, 90, 234],
	rightControls: [1850, 800, 70, 254],
	tightRightControls: [1868, 895, 52, 159],
	rightRail: [1865, 32, 55, 120],
	registeredRightRail: [1600, 32, 32, 120],
	boundedRightRail: [1598, 38, 32, 92],
	selectionRegion: [1600, 32, 320, 1022],
	registeredSelectionRegion: [1600, 32, 320, 748],
	selectionHeader: [1600, 32, 320, 34],
	selectionHeaderOnly: [1632, 32, 288, 34],
	selectionHeaderSeam: [1634, 63, 270, 5],
	belowSelection: [1632, 790, 288, 264],
	status: [0, 1054, 1920, 26],
} as const;

export const gaiaHomeReferenceOffsetY = 135;

export const gaiaHomeCrops = {
	full: [0, 0, 1662, 945],
	tabs: [0, 565, 1050, 50],
	table: [0, 615, 1050, 300],
	left: [0, 615, 300, 300],
	filterSeam: [200, 780, 95, 145],
} as const;

export const writeFrameDiffs = async (directory: string, outputs: { path: string; bytes: Uint8Array }[]) => {
	const { lstat, mkdir, open, rm } = await import("node:fs/promises");
	const { resolve } = await import("node:path");
	await mkdir(directory, { recursive: true });
	for (const { path } of outputs) {
		const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return undefined;
			throw error;
		});
		if (existing) throw new Error(`Refusing to overwrite ${path}`);
	}
	const written: string[] = [];
	try {
		for (const { path, bytes } of outputs) {
			const file = await open(path, "wx");
			written.push(resolve(path));
			try {
				await file.writeFile(bytes);
			} finally {
				await file.close();
			}
		}
	} catch (error) {
		await Promise.all(written.map((path) => rm(path, { force: true })));
		throw error;
	}
};

type FramePaths = [string, string, string];
type Crop = readonly [number, number, number, number];

const compareRegistered = async ([reference, before, after]: FramePaths, crops: Record<string, Crop>, width: number, height: number, referenceOffsetY: number, outputDirectory?: string) => {
	if (outputDirectory) {
		const { resolve, sep } = await import("node:path");
		const out = resolve(outputDirectory);
		if ([reference, before, after].some((path) => resolve(path) === out || resolve(path).startsWith(`${out}${sep}`))) throw new Error("Diff directory must not contain source images");
	}
	const pngPackage = "pngjs";
	const matchPackage = "pixelmatch";
	const [{ PNG }, { default: pixelmatch }] = await Promise.all([import(pngPackage), import(matchPackage)]).catch(() => {
		throw new Error("Install optional comparison dependencies with bun add --no-save pixelmatch@8 pngjs@7");
	});
	const images = await Promise.all([reference, before, after].map(async (path, index) => {
		const expectedHeight = index === 0 ? height + referenceOffsetY : height;
		const png = PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()));
		if (png.width !== width || png.height !== expectedHeight) throw new Error(`${path}: expected a ${width} × ${expectedHeight} PNG`);
		return png;
	}));
	const outputs: { path: string; bytes: Uint8Array }[] = [];
	const results = Object.entries(crops).map(([surface, rect]) => {
		const [x, y, width, height] = rect;
		const [ref, oldFrame, newFrame] = images.map((source, index) => {
			const crop = new PNG({ width, height });
			PNG.bitblt(source, crop, x, index === 0 ? y + referenceOffsetY : y, width, height, 0, 0);
			return crop;
		});
		const diff = (frame: Uint8Array, name: string) => {
			const output = outputDirectory ? new PNG({ width, height }) : undefined;
			const count = pixelmatch(ref.data, frame, output?.data ?? null, width, height, { threshold: 0.1 });
			if (output && outputDirectory) outputs.push({ path: `${outputDirectory}/${surface}-${name}.png`, bytes: PNG.sync.write(output) });
			return 100 * count / (width * height);
		};
		return { surface, rect, before: diff(oldFrame.data, "before"), after: diff(newFrame.data, "after") };
	});
	if (outputDirectory) await writeFrameDiffs(outputDirectory, outputs);
	return results;
};

type RawImage = { width: number; height: number; data: Uint8Array };

const lumaAt = (image: RawImage, x: number, y: number) => {
	const offset = (y * image.width + x) * 4;
	return 0.3 * image.data[offset] + 0.59 * image.data[offset + 1] + 0.11 * image.data[offset + 2];
};

export const gaiaChromeMask = (reference: RawImage, candidate: RawImage, [x, y, width, height]: Crop) => {
	const sampleX = x + width - 3;
	const sampleY = y + Math.min(height - 2, 3);
	const backgrounds = [lumaAt(reference, sampleX, sampleY), lumaAt(candidate, sampleX, sampleY)];
	const inked = (px: number, py: number) => {
		for (let dy = -2; dy <= 2; dy++) {
			for (let dx = -2; dx <= 2; dx++) {
				const nx = px + dx;
				const ny = py + dy;
				if (nx < 0 || ny < 0 || nx >= reference.width || ny >= reference.height) continue;
				if (Math.abs(lumaAt(reference, nx, ny) - backgrounds[0]) > 10 || Math.abs(lumaAt(candidate, nx, ny) - backgrounds[1]) > 10) return true;
			}
		}
		return false;
	};
	const ref = new Uint8Array(width * height * 4).fill(255);
	const cand = new Uint8Array(width * height * 4).fill(255);
	let kept = 0;
	for (let row = 0; row < height; row++) {
		for (let col = 0; col < width; col++) {
			if (inked(x + col, y + row)) continue;
			const source = ((y + row) * reference.width + x + col) * 4;
			const target = (row * width + col) * 4;
			ref.set(reference.data.subarray(source, source + 4), target);
			cand.set(candidate.data.subarray(source, source + 4), target);
			kept++;
		}
	}
	return { ref, cand, kept };
};

export const compareFrameChrome = async (referencePath: string, candidatePath: string, crops: Record<string, Crop> = gaiaFrameCrops) => {
	const pngPackage = "pngjs";
	const matchPackage = "pixelmatch";
	const [{ PNG }, { default: pixelmatch }] = await Promise.all([import(pngPackage), import(matchPackage)]);
	const [reference, candidate] = await Promise.all([referencePath, candidatePath].map(async (path) => PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()))));
	if (reference.width !== candidate.width || reference.height !== candidate.height) throw new Error("Chrome comparison needs equal image sizes");
	return Object.entries(crops).map(([surface, rect]) => {
		const { ref, cand, kept } = gaiaChromeMask(reference, candidate, rect);
		const mismatched = pixelmatch(ref, cand, null, rect[2], rect[3], { threshold: 0.1, includeAA: true });
		return { surface, rect, kept, chrome: kept ? (100 * mismatched) / kept : 0 };
	});
};

export const compareFrame = (paths: FramePaths, outputDirectory?: string) => compareRegistered(paths, gaiaFrameCrops, 1920, 1080, 0, outputDirectory);

export const compareHomeFrame = (paths: FramePaths, outputDirectory?: string) => compareRegistered(paths, gaiaHomeCrops, 1662, 945, gaiaHomeReferenceOffsetY, outputDirectory);

if (import.meta.main) {
	if (Bun.argv[2] === "--chrome") {
		const [reference, candidate] = Bun.argv.slice(3);
		if (!reference || !candidate) throw new Error("Usage: bun scripts/apps/compare-gaia-frame.ts --chrome reference.png candidate.png");
		console.table(await compareFrameChrome(reference, candidate));
		process.exit(0);
	}
	const home = Bun.argv[2] === "--home";
	const [reference, before, after, outputDirectory] = Bun.argv.slice(home ? 3 : 2);
	if (!reference || !before || !after) throw new Error("Usage: bun scripts/apps/compare-gaia-frame.ts [--home] reference.png before.png after.png [diff-directory]");
	console.table(await (home ? compareHomeFrame : compareFrame)([reference, before, after], outputDirectory));
}
