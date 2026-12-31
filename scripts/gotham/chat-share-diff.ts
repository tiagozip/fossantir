import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const regions = [
	["dialog", 0, 0, 549, 394],
	["header", 0, 0, 549, 40],
	["field", 27, 72, 495, 54],
	["card", 27, 175, 495, 147],
	["titleBar", 0, 0, 549, 44],
	["titleInk", 20, 0, 220, 44],
	["titleBarFlat", 245, 0, 250, 44],
	["closeGlyph", 505, 0, 40, 44],
	["messageField", 27, 86, 496, 58],
	["attachmentCard", 27, 184, 496, 147],
	["attachmentPreview", 363, 188, 160, 120],
	["footer", 0, 339, 549, 55],
	["side", 0, 40, 20, 299],
] as const;

const dropRegions = [
	["dropLabel", 0, 0, 320, 80],
	["dropLeading", 0, 0, 32, 80],
	["dropIcon", 32, 0, 48, 80],
	["dropGap", 80, 0, 12, 80],
	["dropLettering", 92, 0, 200, 80],
	["dropTrailing", 292, 0, 28, 80],
] as const;

export const shareChromeSurfaces = [
	["titleBarBand", 0, 0, 549, 44],
	["bodyLeftRail", 0, 44, 27, 295],
	["bodyRightRail", 522, 44, 27, 295],
	["fieldSurface", 27, 86, 496, 58],
	["cardSurface", 27, 184, 496, 147],
	["footerSurface", 0, 339, 549, 55],
] as const;

const luma = (png: PNG, x: number, y: number) => {
	const i = (png.width * y + x) << 2;
	return 0.3 * png.data[i] + 0.59 * png.data[i + 1] + 0.11 * png.data[i + 2];
};

export const chromeOnly = (reference: PNG, candidate: PNG, x: number, y: number, width: number, height: number) => {
	const sampleX = x + width - 3;
	const sampleY = y + Math.min(height - 2, 3);
	const backgrounds = [luma(reference, sampleX, sampleY), luma(candidate, sampleX, sampleY)];
	const inked = (px0: number, py0: number) => {
		for (let dy = -2; dy <= 2; dy++)
			for (let dx = -2; dx <= 2; dx++) {
				const px = px0 + dx;
				const py = py0 + dy;
				if (px < 0 || py < 0 || px >= reference.width || py >= reference.height) continue;
				if (Math.abs(luma(reference, px, py) - backgrounds[0]) > 10 || Math.abs(luma(candidate, px, py) - backgrounds[1]) > 10) return true;
			}
		return false;
	};
	const ref = new PNG({ width, height });
	const cand = new PNG({ width, height });
	ref.data.fill(255);
	cand.data.fill(255);
	let kept = 0;
	for (let dy = 0; dy < height; dy++)
		for (let dx = 0; dx < width; dx++) {
			if (inked(x + dx, y + dy)) continue;
			const source = (reference.width * (y + dy) + (x + dx)) << 2;
			const target = (width * dy + dx) << 2;
			reference.data.copy(ref.data, target, source, source + 4);
			candidate.data.copy(cand.data, target, source, source + 4);
			kept++;
		}
	return { ref, cand, kept };
};

const load = async (path: string) => PNG.sync.read(Buffer.from(await Bun.file(path).bytes()));

const registrations = {
	share: { x: 557, y: 408, width: 549, height: 394 },
	drop: { x: 808, y: 629, width: 320, height: 80 },
};

const registerDropRender = (frame: PNG) => {
	if (frame.width !== 1662 || frame.height !== 952) return frame;
	const { x, y, width, height } = registrations.drop;
	const crop = new PNG({ width, height });
	PNG.bitblt(frame, crop, x, y - 128, width, height, 0, 0);
	return crop;
};

const registerReference = (frame: PNG, mode: keyof typeof registrations) => {
	const { x, y, width, height } = registrations[mode];
	if (frame.width === width && frame.height === height) return frame;
	if (frame.width !== 1662 || frame.height !== 1080) throw new Error(`expected a ${width}x${height} native reference crop or 1662x1080 Europa frame`);
	const crop = new PNG({ width, height });
	PNG.bitblt(frame, crop, x, y, width, height, 0, 0);
	return crop;
};

if (import.meta.main) {
	const [referencePath, renderPath, flag] = process.argv.slice(2);
	if (!referencePath || !renderPath || (flag && flag !== "--drop" && flag !== "--chrome")) throw new Error("usage: bun scripts/gotham/chat-share-diff.ts reference.png render.png [--drop|--chrome]");
	const mode = flag === "--drop" ? "drop" : "share";
	const [frame, local] = await Promise.all([load(referencePath), load(renderPath)]);
	const reference = registerReference(frame, mode);
	const render = mode === "drop" ? registerDropRender(local) : local;
	const { width, height } = reference;
	const extraColumn = mode === "share" && render.width === width + 1;
	if ((render.width !== width && !extraColumn) || render.height !== height) throw new Error(`expected a ${width}x${height} local crop${mode === "share" ? " or 550x394 dialog capture" : " or 1662x952 Europa viewport"}`);
	if (flag === "--chrome") {
		const chrome = shareChromeSurfaces.map(([name, x, y, width, height]) => {
			const { ref, cand, kept } = chromeOnly(reference, render, x, y, width, height);
			const changed = pixelmatch(ref.data, cand.data, null, width, height, { threshold: 0.1 });
			return { name, x, y, width, height, kept, changed, percent: kept ? 100 * changed / kept : 0 };
		});
		console.log(JSON.stringify(chrome, null, 2));
		process.exit(0);
	}
	const selected = mode === "drop" ? dropRegions : regions;
	const result = selected.map(([name, x, y, width, height]) => {
		const a = new PNG({ width, height });
		const b = new PNG({ width, height });
		PNG.bitblt(reference, a, x, y, width, height, 0, 0);
		PNG.bitblt(render, b, x, y, width, height, 0, 0);
		const changed = pixelmatch(a.data, b.data, null, width, height, { threshold: 0.1 });
		return { name, x, y, width, height, changed, percent: 100 * changed / (width * height) };
	});
	console.log(JSON.stringify(result, null, 2));
}
