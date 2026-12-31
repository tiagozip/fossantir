import { writeShellDetailOutputs } from "./shell-detail-output";
export { writeShellDetailOutputs } from "./shell-detail-output";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

type Rect = { x: number; y: number; width: number; height: number };

const bar = { x: 0, y: 0, width: 1203, height: 24 } as const;

const searchRegions = {
	Search: { x: 1108, y: 0, width: 95, height: 24 },
	SearchTop: { x: 1155, y: 2, width: 35, height: 4 },
	SearchBottom: { x: 1155, y: 16, width: 35, height: 5 },
	SearchRight: { x: 1193, y: 3, width: 6, height: 17 },
} as const;

const registerAccountSearch = (reference: Rect) => ({ reference, local: { ...reference, x: reference.x - 28 } });

export const shellDetailRegions = {
	shareBefore: { reference: { x: 1070, y: 5, width: 32, height: 14 }, local: { x: 1047, y: 4, width: 32, height: 14 } },
	share: { reference: { x: 1070, y: 5, width: 32, height: 14 }, local: { x: 1049, y: 4, width: 32, height: 14 } },
	shareMergedBefore: { reference: { x: 1070, y: 5, width: 32, height: 14 }, local: { x: 1062, y: 4, width: 32, height: 14 } },
	shareMerged: { reference: { x: 1070, y: 5, width: 32, height: 14 }, local: { x: 1064, y: 4, width: 32, height: 14 } },
	file: { reference: { x: 382, y: 5, width: 18, height: 14 }, local: { x: 296, y: 4, width: 18, height: 14 } },
	background: { reference: { x: 500, y: 0, width: 250, height: 24 }, local: { x: 500, y: 0, width: 250, height: 24 } },
	gaiaBar: { reference: bar, local: bar },
	chatBar: { reference: bar, local: bar },
	gaiaSearch: { reference: searchRegions.Search, local: searchRegions.Search },
	gaiaSearchTop: { reference: searchRegions.SearchTop, local: searchRegions.SearchTop },
	gaiaSearchBottom: { reference: searchRegions.SearchBottom, local: searchRegions.SearchBottom },
	gaiaSearchRight: { reference: searchRegions.SearchRight, local: searchRegions.SearchRight },
	chatSearch: { reference: searchRegions.Search, local: searchRegions.Search },
	chatSearchTop: { reference: searchRegions.SearchTop, local: searchRegions.SearchTop },
	chatSearchBottom: { reference: searchRegions.SearchBottom, local: searchRegions.SearchBottom },
	chatSearchRight: { reference: searchRegions.SearchRight, local: searchRegions.SearchRight },
	gaiaSearchAccount: registerAccountSearch({ x: 1108, y: 2, width: 91, height: 20 }),
	gaiaSearchAccountTop: registerAccountSearch(searchRegions.SearchTop),
	gaiaSearchAccountBottom: registerAccountSearch(searchRegions.SearchBottom),
	gaiaSearchAccountRight: registerAccountSearch(searchRegions.SearchRight),
	chatSearchAccount: registerAccountSearch({ x: 1092, y: 2, width: 107, height: 20 }),
	chatSearchAccountTop: registerAccountSearch(searchRegions.SearchTop),
	chatSearchAccountBottom: registerAccountSearch(searchRegions.SearchBottom),
	chatSearchAccountRight: registerAccountSearch(searchRegions.SearchRight),
	gaiaVideoField: { reference: { x: 1774, y: 5, width: 140, height: 22 }, local: { x: 1756, y: 5, width: 140, height: 22 } },
	gaiaVideoCommon: { reference: { x: 1774, y: 5, width: 120, height: 20 }, local: { x: 1756, y: 5, width: 120, height: 20 } },
	gaiaVideoText: { reference: { x: 1799, y: 10, width: 50, height: 14 }, local: { x: 1790, y: 7, width: 50, height: 14 } },
	gaiaVideoSameYText: { reference: { x: 1799, y: 5, width: 50, height: 20 }, local: { x: 1790, y: 5, width: 50, height: 20 } },
	gaiaVideoFieldText: { reference: { x: 1799, y: 5, width: 50, height: 20 }, local: { x: 1781, y: 5, width: 50, height: 20 } },
	gaiaVideoLauncher: { reference: { x: 0, y: 0, width: 59, height: 32 }, local: { x: 0, y: 0, width: 59, height: 32 } },
	gaiaVideoLauncherMark: { reference: { x: 9, y: 5, width: 23, height: 22 }, local: { x: 9, y: 5, width: 23, height: 22 } },
	gaiaVideoLauncherCaret: { reference: { x: 32, y: 7, width: 25, height: 18 }, local: { x: 32, y: 7, width: 25, height: 18 } },
} as const;

export const shellDetailSources = {
	shareBefore: "G-Cloud15 Gaia p17",
	share: "G-Cloud15 Gaia p17",
	shareMergedBefore: "G-Cloud15 Gaia p17 (merged shell, former Share typography)",
	shareMerged: "G-Cloud15 Gaia p17 (merged shell)",
	file: "G-Cloud15 Gaia p17",
	background: "G-Cloud15 Chat p16 (background sanity check only)",
	gaiaBar: "G-Cloud15 Gaia p17",
	chatBar: "G-Cloud15 Chat p16",
	gaiaSearch: "G-Cloud15 Gaia p17",
	gaiaSearchTop: "G-Cloud15 Gaia p17",
	gaiaSearchBottom: "G-Cloud15 Gaia p17",
	gaiaSearchRight: "G-Cloud15 Gaia p17",
	chatSearch: "G-Cloud15 Chat p16",
	chatSearchTop: "G-Cloud15 Chat p16",
	chatSearchBottom: "G-Cloud15 Chat p16",
	chatSearchRight: "G-Cloud15 Chat p16",
	gaiaSearchAccount: "G-Cloud15 Gaia p17 (local bar with Account)",
	gaiaSearchAccountTop: "G-Cloud15 Gaia p17 (local bar with Account)",
	gaiaSearchAccountBottom: "G-Cloud15 Gaia p17 (local bar with Account)",
	gaiaSearchAccountRight: "G-Cloud15 Gaia p17 (local bar with Account)",
	chatSearchAccount: "G-Cloud15 Chat p16 (local bar with Account)",
	chatSearchAccountTop: "G-Cloud15 Chat p16 (local bar with Account)",
	chatSearchAccountBottom: "G-Cloud15 Chat p16 (local bar with Account)",
	chatSearchAccountRight: "G-Cloud15 Chat p16 (local bar with Account)",
	gaiaVideoField: "Q5uVckUvGcQ Gaia 00:15 (field-left registration, includes local Account)",
	gaiaVideoCommon: "Q5uVckUvGcQ Gaia 00:15 (common field footprint)",
	gaiaVideoText: "Q5uVckUvGcQ Gaia 00:15 (registered placeholder)",
	gaiaVideoSameYText: "Q5uVckUvGcQ Gaia 00:15 (horizontal registration, independent baselines)",
	gaiaVideoFieldText: "Q5uVckUvGcQ Gaia 00:15 (field-relative placeholder, same 25px inset from the field edge)",
	gaiaVideoLauncher: "Q5uVckUvGcQ Gaia 00:15 (closed launcher)",
	gaiaVideoLauncherMark: "Q5uVckUvGcQ Gaia 00:15 (closed launcher mark)",
	gaiaVideoLauncherCaret: "Q5uVckUvGcQ Gaia 00:15 (closed launcher caret)",
} as const;

export const cropShellDetail = (png: PNG, rect: Rect) => {
	if (!Object.values(rect).every(Number.isInteger) || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1 || rect.x + rect.width > png.width || rect.y + rect.height > png.height) throw new Error("Crop must fit inside the source PNG");
	const result = new PNG({ width: rect.width, height: rect.height });
	PNG.bitblt(png, result, rect.x, rect.y, rect.width, rect.height, 0, 0);
	return result;
};

export const compareShellDetail = (reference: PNG, local: PNG) => {
	if (reference.width !== local.width || reference.height !== local.height) throw new Error("Crops must have identical dimensions");
	const diff = new PNG({ width: reference.width, height: reference.height });
	const pixels = pixelmatch(reference.data, local.data, diff.data, reference.width, reference.height, { threshold: 0.1 });
	return { pixels, percent: Number((100 * pixels / (reference.width * reference.height)).toFixed(4)), diff };
};

export const partitionGaiaVideoField = (reference: PNG, local: PNG) => {
	const { width, height } = shellDetailRegions.gaiaVideoField.reference;
	if ([reference, local].some((png) => png.width !== width || png.height !== height)) throw new Error("Expected 140x22 registered Gaia Search crops");
	const mask = new PNG({ width, height });
	pixelmatch(reference.data, local.data, mask.data, width, height, { threshold: 0.1, diffMask: true });
	const counts = { interior: 0, perimeter: 0, lowerRows: 0, gap: 0, account: 0 };
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (!mask.data[(y * width + x) * 4 + 3]) continue;
			if (x >= 126) counts.account++;
			else if (x >= 120) counts.gap++;
			else if (y >= 20) counts.lowerRows++;
			else if (x === 0 || x === 119 || y === 0 || y === 19) counts.perimeter++;
			else counts.interior++;
		}
	}
	return counts;
};

if (import.meta.main) {
	const [referencePath, localPath, output, region] = Bun.argv.slice(2);
	if (!referencePath || !localPath || !output || !Object.hasOwn(shellDetailRegions, region)) throw new Error(`Usage: bun scripts/apps/shell-detail-diff.ts reference.png local-scaled.png /tmp/output ${Object.keys(shellDetailRegions).join("|")}`);
	const [reference, local] = await Promise.all([referencePath, localPath].map(async (path) => PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()))));
	if (region.startsWith("gaiaVideo")) {
		if (reference.width !== 1920 || reference.height !== 1080 || local.width !== 1920 || local.height !== 1080) throw new Error("Expected 1920x1080 Gaia video and local full-viewport PNGs");
	} else if (reference.width !== 1203 || reference.height !== 616 || local.width !== 1203 || local.height !== 24) throw new Error("Expected a 1203x616 reference and a 1604x32 local bar Lanczos-scaled to 1203x24; use the app specified by the selected region");
	const rectangles = shellDetailRegions[region as keyof typeof shellDetailRegions];
	const referenceCrop = cropShellDetail(reference, rectangles.reference);
	const localCrop = cropShellDetail(local, rectangles.local);
	const result = compareShellDetail(referenceCrop, localCrop);
	await writeShellDetailOutputs(referencePath, localPath, output, region, [
		PNG.sync.write(referenceCrop),
		PNG.sync.write(localCrop),
		PNG.sync.write(result.diff),
	]);
	console.log(JSON.stringify({ region, source: shellDetailSources[region as keyof typeof shellDetailSources], threshold: 0.1, reference: rectangles.reference, local: rectangles.local, pixels: result.pixels, percent: result.percent, partition: region === "gaiaVideoField" ? partitionGaiaVideoField(referenceCrop, localCrop) : undefined }, null, 2));
}
