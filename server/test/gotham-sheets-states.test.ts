import { expect, test } from "bun:test";
import { compareCells, saveFailure, selectionSummary, sheetView } from "../../web/gotham/sheets-state";

const base = { loaded: true, failed: false, total: 5, shown: 5, statusTab: "all", filtering: false };

test("sheet view is loading until the objects arrive", () => {
	expect(sheetView({ ...base, loaded: false, total: 0, shown: 0 })).toBe("loading");
});

test("a failed fetch is an error, not an empty type", () => {
	expect(sheetView({ ...base, loaded: false, failed: true, total: 0, shown: 0 })).toBe("error");
	expect(sheetView({ ...base, loaded: true, failed: true, total: 0, shown: 0 })).toBe("error");
});

test("a type with no objects is empty", () => {
	expect(sheetView({ ...base, total: 0, shown: 0 })).toBe("empty");
});

test("filters that hide every row say so", () => {
	expect(sheetView({ ...base, shown: 0, filtering: true })).toBe("no-match");
	expect(sheetView({ ...base, shown: 0, filtering: true, statusTab: "Escalated" })).toBe("no-match");
});

test("an empty status tab is its own state", () => {
	expect(sheetView({ ...base, shown: 0, statusTab: "Escalated" })).toBe("no-status");
});

test("rows show when any row is visible", () => {
	expect(sheetView({ ...base, shown: 2, filtering: true, statusTab: "Reviewed" })).toBe("rows");
});

test("save failures name the cause", () => {
	expect(saveFailure(new Error("403 forbidden"))).toBe("Could not save: 403 forbidden");
	expect(saveFailure("x")).toBe("Could not save: request failed");
});

test("an ontology without object types does not spin forever", () => {
	expect(sheetView({ ...base, loaded: false, total: 0, shown: 0, noTypes: true })).toBe("no-types");
	expect(sheetView({ ...base, noTypes: false })).toBe("rows");
});

test("the footer prompt shows when nothing is selected", () => {
	expect(selectionSummary({ visible: 0, hidden: 0, rows: 12 })).toBe("Select rows to triage them or send them to another app");
});

test("the footer counts visible selected rows", () => {
	expect(selectionSummary({ visible: 3, hidden: 0, rows: 12 })).toBe("3 of 12 rows selected");
});

test("the footer admits selected rows hidden by the filters", () => {
	expect(selectionSummary({ visible: 2, hidden: 4, rows: 6 })).toBe("2 of 6 rows selected, 4 hidden");
	expect(selectionSummary({ visible: 0, hidden: 1, rows: 6 })).toBe("1 selected row is hidden by the filters");
	expect(selectionSummary({ visible: 0, hidden: 5, rows: 6 })).toBe("5 selected rows are hidden by the filters");
});

test("blank cells sort last in both directions", () => {
	const sorted = (dir: 1 | -1) => [3, null, 1, "", 2].sort((a, b) => compareCells(a, b, dir));
	expect(sorted(1)).toEqual([1, 2, 3, null, ""]);
	expect(sorted(-1)).toEqual([3, 2, 1, null, ""]);
});

test("numbers sort numerically and text sorts naturally", () => {
	expect(compareCells(9, 10, 1)).toBeLessThan(0);
	expect(compareCells("item 9", "item 10", 1)).toBeLessThan(0);
	expect(compareCells("item 9", "item 10", -1)).toBeGreaterThan(0);
});
