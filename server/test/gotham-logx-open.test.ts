import { expect, test } from "bun:test";
import { boardIsOpening } from "../../web/gotham/logx-open";

test("writes wait for the board named in the current URL", () => {
	expect(boardIsOpening("", undefined)).toBe(false);
	expect(boardIsOpening("?plan=board-a", undefined)).toBe(true);
	expect(boardIsOpening("?plan=board-a", "board-a")).toBe(false);
	expect(boardIsOpening("?plan=board-b", "board-a")).toBe(true);
	expect(boardIsOpening("?plan=", undefined)).toBe(false);
});
