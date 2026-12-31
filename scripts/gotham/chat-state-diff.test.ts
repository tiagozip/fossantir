import { expect, test } from "bun:test";
import { compareChatState } from "./chat-state-diff";

const image = (value: number) => ({ width: 2, height: 1, data: Uint8Array.from([value, value, value, 255, value, value, value, 255]) });
const tools = {
	decode: () => image(0),
	compare: (a: Uint8Array, b: Uint8Array) => {
		let count = 0;
		for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) count++;
		return count;
	},
};

test("reports both registered crop differences without resizing", () => {
	const result = compareChatState(image(0), image(255), image(0), tools);
	expect(result.width).toBe(2);
	expect(result.height).toBe(1);
	expect(result.threshold).toBe(0.1);
	expect(result.before).toEqual({ differingPixels: 2, percent: 100 });
	expect(result.after).toEqual({ differingPixels: 0, percent: 0 });
});

test("rejects incompatible and malformed image buffers", () => {
	expect(() => compareChatState(image(0), { ...image(0), width: 1 }, image(0), tools)).toThrow();
	expect(() => compareChatState(image(0), image(0), { ...image(0), data: new Uint8Array(2) }, tools)).toThrow();
});
