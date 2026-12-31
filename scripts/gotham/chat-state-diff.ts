import { readFileSync } from "node:fs";

type Image = { width: number; height: number; data: Uint8Array };
type Tools = {
	decode: (data: Uint8Array) => Image;
	compare: (a: Uint8Array, b: Uint8Array, output: null, width: number, height: number, options: { threshold: number }) => number;
};

export const stateImageTools = (): Tools => {
	try {
		const pixelmatch = import.meta.require("pixelmatch");
		const { PNG } = import.meta.require("pngjs");
		return { decode: (data) => PNG.sync.read(data), compare: pixelmatch.default ?? pixelmatch };
	} catch {
		throw new Error("Install optional comparison packages: bun add --no-save pixelmatch pngjs");
	}
};

export const compareChatState = (reference: Image, before: Image, after: Image, tools: Tools) => {
	for (const image of [reference, before, after]) {
		if (!Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width <= 0 || image.height <= 0 || image.data.length !== image.width * image.height * 4) throw new Error("Expected a nonempty RGBA image");
		if (image.width !== reference.width || image.height !== reference.height) throw new Error("Reference, before and after crops must have identical dimensions; no implicit resizing");
	}
	const { width, height } = reference;
	const score = (image: Image) => {
		const differingPixels = tools.compare(reference.data, image.data, null, width, height, { threshold: 0.1 });
		return { differingPixels, percent: 100 * differingPixels / (width * height) };
	};
	return { width, height, threshold: 0.1, before: score(before), after: score(after) };
};

if (import.meta.main) {
	const paths = process.argv.slice(2);
	if (paths.length !== 3) throw new Error("Usage: bun scripts/gotham/chat-state-diff.ts reference.png before.png after.png");
	const bytes = paths.map((path) => readFileSync(path));
	const tools = stateImageTools();
	const [reference, before, after] = bytes.map((data) => tools.decode(data));
	console.log(JSON.stringify(compareChatState(reference, before, after, tools), null, 2));
}
