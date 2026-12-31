import { expect, test } from "bun:test";
import { selectResult } from "../../web/gotham/graph-result-selection";

test("plain click replaces and ctrl click toggles individual search results", () => {
	const first = selectResult(new Set([0, 2]), 1, 0, false, false);
	expect([...first]).toEqual([1]);
	const more = selectResult(first, 3, 1, true, false);
	expect([...more]).toEqual([1, 3]);
	expect([...selectResult(more, 1, 3, true, false)]).toEqual([3]);
	expect([...first]).toEqual([1]);
});

test("shift selects the inclusive range in either direction from the last anchor", () => {
	const previous = new Set([1]);
	expect([...selectResult(previous, 1, 4, false, true)]).toEqual([1, 2, 3, 4]);
	expect([...selectResult(previous, 5, 3, true, true)]).toEqual([1, 3, 4, 5]);
	expect([...selectResult(previous, 5, undefined, false, true)]).toEqual([5]);
});
