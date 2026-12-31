import { lstat, unlink } from "node:fs/promises";

export type TrackedFile = { path: string; dev: bigint; ino: bigint };

export type PixelImage = { width: number; height: number; data: Uint8Array };
export type PixelRegion = { x: number; y: number; width: number; height: number };

export const validatePixelRegion = (image: PixelImage, region: PixelRegion) => {
	if (![image.width, image.height, region.x, region.y, region.width, region.height].every(Number.isInteger)) throw new Error("Image and crop dimensions must be integers");
	if (image.width <= 0 || image.height <= 0 || image.data.length !== image.width * image.height * 4) throw new Error("Image must contain width × height RGBA pixels");
	if (region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 || region.x + region.width > image.width || region.y + region.height > image.height) throw new Error("Crop extends outside the image");
};

export const cropPixels = (image: PixelImage, region: PixelRegion): PixelImage => {
	validatePixelRegion(image, region);
	const data = new Uint8Array(region.width * region.height * 4);
	for (const y of Array.from({ length: region.height }, (_, index) => index)) {
		const start = ((region.y + y) * image.width + region.x) * 4;
		data.set(image.data.subarray(start, start + region.width * 4), y * region.width * 4);
	}
	return { width: region.width, height: region.height, data };
};

export const writeTrackedFile = async (
	path: string,
	bytes: Uint8Array,
	created: TrackedFile[],
	openFile: typeof import("node:fs/promises").open,
) => {
	let file: Awaited<ReturnType<typeof openFile>> | undefined;
	try {
		file = await openFile(path, "wx");
		const { dev, ino } = await file.stat({ bigint: true });
		created.push({ path, dev, ino });
		await file.writeFile(bytes);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`Refusing to overwrite existing comparison output: ${path}`, { cause: error });
		throw error;
	} finally {
		await file?.close();
	}
};

export const removeTrackedFiles = async (created: TrackedFile[]) => {
	await Promise.allSettled(created.map(async ({ path, dev, ino }) => {
		const current = await lstat(path, { bigint: true });
		if (current.dev !== dev || current.ino !== ino) return;
		await unlink(path);
	}));
};

export const pixelPercent = (changed: number, width: number, height: number) => {
	if (![changed, width, height].every(Number.isInteger) || width <= 0 || height <= 0 || changed < 0 || changed > width * height) throw new Error("Invalid pixel mismatch count or dimensions");
	return Number(((changed / (width * height)) * 100).toFixed(2));
};
