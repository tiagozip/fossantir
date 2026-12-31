export type DetailCrop = [number, number, number, number];

export const validateDetailCrop = (rect: DetailCrop, width: number, height: number) => {
	const [x, y, w, h] = rect;
	if (rect.length !== 4 || !rect.every(Number.isSafeInteger) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) throw new Error(`Crop ${rect.join(",")} is outside ${width}x${height}`);
};

export const compareGaiaDetail = async (paths: [string, string, string], crops: [DetailCrop, DetailCrop, DetailCrop]) => {
	const [width, height] = crops[0].slice(2);
	if (crops.some((rect) => rect[2] !== width || rect[3] !== height)) throw new Error("Native crops must have equal dimensions; resize inputs explicitly before comparing different scales");
	for (const rect of crops) validateDetailCrop(rect, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
	const pngPackage = "pngjs";
	const matchPackage = "pixelmatch";
	const [{ PNG }, { default: pixelmatch }] = await Promise.all([import(pngPackage), import(matchPackage)]).catch(() => {
		throw new Error("Install optional comparison dependencies with bun add --no-save pixelmatch@8 pngjs@7");
	});
	const images = await Promise.all(paths.map(async (path) => PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()))));
	const pixels = images.map((source, i) => {
		validateDetailCrop(crops[i], source.width, source.height);
		const crop = new PNG({ width, height });
		PNG.bitblt(source, crop, ...crops[i], 0, 0);
		return crop.data;
	});
	const diff = (frame: Uint8Array) => 100 * pixelmatch(pixels[0], frame, null, width, height, { threshold: 0.1 }) / (width * height);
	return { paths, crops, threshold: 0.1, before: diff(pixels[1]), after: diff(pixels[2]) };
};

if (import.meta.main) {
	const args = Bun.argv.slice(2);
	if (args.length !== 6) throw new Error("Usage: bun scripts/apps/compare-gaia-detail.ts reference.png before.png after.png ref-x,y,w,h before-x,y,w,h after-x,y,w,h");
	const paths = args.slice(0, 3) as [string, string, string];
	const crops = args.slice(3).map((arg) => {
		const rect = arg.split(",").map(Number);
		if (rect.length !== 4) throw new Error("Each crop requires x,y,width,height");
		return rect as DetailCrop;
	}) as [DetailCrop, DetailCrop, DetailCrop];
	console.log(JSON.stringify(await compareGaiaDetail(paths, crops), null, 2));
}
