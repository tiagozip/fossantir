import { resolve, sep } from "node:path";
import { writeFrameDiffs } from "./compare-gaia-frame";

type Rect = readonly [number, number, number, number];
export const gaiaStateCrops: Record<string, { reference: Rect; local: Rect; isolated: Rect }> = {
	additional: { reference: [1642, 677, 265, 24], local: [1644, 483, 265, 24], isolated: [1644, 452, 265, 24] },
	enhancements: { reference: [1642, 713, 265, 34], local: [1642, 519, 265, 34], isolated: [1642, 488, 265, 34] },
	appearance: { reference: [1642, 747, 265, 34], local: [1642, 554, 265, 34], isolated: [1642, 523, 265, 34] },
};

export const compareGaiaStates = async (paths: [string, string, string], mode: "local" | "isolated" = "local", outputDirectory?: string) => {
	if (outputDirectory) {
		const directory = resolve(outputDirectory);
		if (paths.some((path) => resolve(path) === directory || resolve(path).startsWith(`${directory}${sep}`))) throw new Error("Diff directory must not contain source images");
	}
	const [{ PNG }, { default: pixelmatch }] = await Promise.all([import("pngjs"), import("pixelmatch")]);
	const frames = await Promise.all(paths.map(async (path) => {
		const frame = PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()));
		if (frame.width !== 1920 || frame.height !== 1080) throw new Error(`${path}: expected a 1920 × 1080 PNG`);
		return frame;
	}));
	const outputs: { path: string; bytes: Uint8Array }[] = [];
	const results = Object.entries(gaiaStateCrops).map(([surface, registration]) => {
		const [, , width, height] = registration.reference;
		const crops = frames.map((frame, index) => {
			const [x, y] = index === 0 ? registration.reference : registration[mode];
			const crop = new PNG({ width, height });
			PNG.bitblt(frame, crop, x, y, width, height, 0, 0);
			return crop;
		});
		const compare = (index: number, name: string) => {
			const mask = new PNG({ width, height });
			const count = pixelmatch(crops[0].data, crops[index].data, mask.data, width, height, { threshold: 0.1 });
			if (outputDirectory) {
				const side = new PNG({ width: width * 2, height });
				const overlay = new PNG({ width, height });
				PNG.bitblt(crops[0], side, 0, 0, width, height, 0, 0);
				PNG.bitblt(crops[index], side, 0, 0, width, height, width, 0);
				for (let pixel = 0; pixel < overlay.data.length; pixel++) overlay.data[pixel] = pixel % 4 === 3 ? 255 : Math.round((crops[0].data[pixel] + crops[index].data[pixel]) / 2);
				for (const [kind, image] of [["diff", mask], ["side", side], ["overlay", overlay]] as const) outputs.push({ path: `${outputDirectory}/${surface}-${name}-${kind}.png`, bytes: PNG.sync.write(image) });
			}
			return count / (width * height) * 100;
		};
		return { surface, reference: registration.reference, local: registration[mode], before: compare(1, "before"), after: compare(2, "after") };
	});
	if (outputDirectory) await writeFrameDiffs(outputDirectory, outputs);
	return results;
};

if (import.meta.main) {
	const isolated = Bun.argv[2] === "--isolated";
	const [reference, before, after, directory] = Bun.argv.slice(isolated ? 3 : 2);
	if (!reference || !before || !after) throw new Error("Usage: bun scripts/apps/compare-gaia-states.ts [--isolated] reference.png before.png after.png [diff-directory]");
	console.table(await compareGaiaStates([reference, before, after], isolated ? "isolated" : "local", directory));
}
