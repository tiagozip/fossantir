import { expect, test } from "bun:test";
import { compareExplorerStateChrome, compareExplorerStateDirect, stateChromeSurfaces, stateDirectRegions } from "../../scripts/footage/explorer-state-compare";

const fillRect = (image: { width: number; height: number; data: Uint8Array }, x: number, y: number, width: number, height: number, rgb: readonly [number, number, number]) => {
	for (let dy = 0; dy < height; dy++) {
		for (let dx = 0; dx < width; dx++) {
			const offset = ((y + dy) * image.width + (x + dx)) * 4;
			image.data[offset] = rgb[0];
			image.data[offset + 1] = rgb[1];
			image.data[offset + 2] = rgb[2];
			image.data[offset + 3] = 255;
		}
	}
};

const makeFrame = () => {
	const data = new Uint8Array(1161 * 653 * 4);
	const image = { width: 1161, height: 653, data };
	fillRect(image, 0, 0, 1161, 653, [37, 42, 49]);
	return image;
};

test("registers pictured selected-row fill and top-edge crops at native 1161x653 coordinates", () => {
	const reference = makeFrame();
	const actual = makeFrame();
	fillRect(reference, 46, 235, 182, 17, [39, 57, 81]);
	fillRect(actual, 6, 118, 182, 16, [39, 57, 81]);
	fillRect(reference, 50, 235, 175, 1, [76, 98, 129]);
	fillRect(actual, 9, 118, 175, 1, [76, 98, 129]);
	const result = compareExplorerStateDirect(reference, actual);
	expect(result.map(({ name, width, height }) => ({ name, width, height }))).toEqual(
		stateDirectRegions.map(({ name, width, height }) => ({ name, width, height })),
	);
	expect(result[1].pixels).toBe(0);
	expect(result[2].pixels).toBe(0);
	fillRect(actual, 9, 118, 10, 1, [37, 42, 49]);
	const brokenEdge = compareExplorerStateDirect(reference, actual);
	expect(brokenEdge[2].pixels).toBe(10);
});

test("masks unlike text and glyphs while catching an unselected property row fill", () => {
	const reference = makeFrame();
	const actual = makeFrame();
	fillRect(reference, 46, 235, 182, 16, [39, 57, 81]);
	fillRect(actual, 6, 118, 182, 16, [39, 57, 81]);
	fillRect(reference, 60, 239, 44, 7, [138, 188, 255]);
	fillRect(actual, 20, 122, 32, 7, [138, 187, 255]);
	fillRect(reference, 995, 358, 90, 24, [171, 179, 191]);
	fillRect(actual, 995, 133, 60, 16, [171, 179, 191]);
	fillRect(reference, 1040, 152, 40, 10, [76, 144, 240]);
	fillRect(actual, 1040, 96, 40, 10, [76, 144, 240]);

	const matched = compareExplorerStateChrome(reference, actual);
	expect(matched.map((surface) => surface.name)).toEqual(stateChromeSurfaces.map((surface) => surface.name));
	for (const surface of matched) {
		expect(surface.kept).toBeGreaterThan(0);
		expect(surface.kept).toBeLessThan(surface.width * surface.height);
		expect(surface.pixels).toBe(0);
		expect(surface.percent).toBe(0);
	}

	fillRect(actual, 6, 118, 182, 16, [37, 42, 49]);
	const unselected = compareExplorerStateChrome(reference, actual);
	expect(unselected[0].kept).toBeGreaterThan(0);
	expect(unselected[0].percent).toBe(100);
	expect(unselected[0].mae).toBeGreaterThan(15);
});

test("rejects resized frames", () => {
	expect(() => compareExplorerStateDirect({ width: 800, height: 600, data: new Uint8Array(800 * 600 * 4) }, makeFrame())).toThrow("1161x653");
});
