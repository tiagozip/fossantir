import { expect, test } from "bun:test";
import { activateRow } from "../../web/gotham/logx-keyboard";

test("stock rows activate from Enter or Space only", () => {
	let activations = 0;
	const activate = () => { activations++; };
	expect(activateRow("Tab", activate)).toBe(false);
	expect(activateRow("Enter", activate)).toBe(true);
	expect(activateRow(" ", activate)).toBe(true);
	expect(activations).toBe(2);
});
