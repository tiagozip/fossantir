type Crop = readonly [number, number, number, number];
type Pair = readonly [Crop, Crop, Crop];

export const followerCrops = {
	leftFill: [[1, 70, 2, 360], [0, 70, 2, 360], [0, 70, 2, 360]],
	bannerFill: [[355, 32, 146, 3], [355, 32, 146, 3], [355, 32, 146, 3]],
	bannerDiagnostic: [[355, 30, 146, 19], [295, 8, 146, 19], [295, 0, 146, 19]],
} as const satisfies Record<string, Pair>;

export const compareFollowerCues = async (paths: readonly [string, string, string]) => {
	const pngPackage = "pngjs";
	const matchPackage = "pixelmatch";
	const [{ PNG }, { default: pixelmatch }] = await Promise.all([import(pngPackage), import(matchPackage)]).catch(() => {
		throw new Error("Install optional comparison dependencies with bun add --no-save pixelmatch@8 pngjs@7");
	});
	const images = await Promise.all(paths.map(async (path) => {
		const png = PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()));
		if (png.width !== 854 || png.height !== 480) throw new Error(`${path}: expected an 854 × 480 PNG`);
		return png;
	}));
	return Object.entries(followerCrops).map(([surface, rectangles]) => {
		const [, , width, height] = rectangles[0];
		const [reference, before, after] = rectangles.map(([x, y], index) => {
			const crop = new PNG({ width, height });
			PNG.bitblt(images[index], crop, x, y, width, height, 0, 0);
			return crop.data;
		});
		const mismatch = (data: Uint8Array) => 100 * pixelmatch(reference, data, null, width, height, { threshold: 0.1 }) / (width * height);
		return { surface, before: mismatch(before), after: mismatch(after) };
	});
};

if (import.meta.main) {
	const [reference, before, after] = Bun.argv.slice(2);
	if (!reference || !before || !after) throw new Error("Usage: bun scripts/apps/compare-gaia-follow.ts reference.png before.png after.png");
	console.table(await compareFollowerCues([reference, before, after]));
}
