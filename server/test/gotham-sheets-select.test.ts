import { expect, test } from "bun:test";
import { clickSelect, contextTargets, copyResult, csvFileName, dropColumn, moveColumn, orderColumns, navTarget, rangeBetween, statusShortcut, stepFocus, toCsv, toggleHidden, toTsv } from "../../web/gotham/sheets-select";

const keys = ["a", "b", "c", "d", "e"];

test("range runs between the anchor and the target in either direction", () => {
	expect(rangeBetween(keys, "b", "d")).toEqual(["b", "c", "d"]);
	expect(rangeBetween(keys, "d", "b")).toEqual(["b", "c", "d"]);
	expect(rangeBetween(keys, undefined, "c")).toEqual(["c"]);
	expect(rangeBetween(keys, "gone", "c")).toEqual(["c"]);
	expect(rangeBetween(keys, "a", "gone")).toEqual([]);
});

test("a plain click toggles one row and shift adds the range without dropping others", () => {
	const one = clickSelect(new Set(), keys, undefined, "b", false);
	expect([...one]).toEqual(["b"]);
	expect([...clickSelect(one, keys, "b", "b", false)]).toEqual([]);
	const ranged = clickSelect(new Set(["a"]), keys, "b", "d", true);
	expect([...ranged].sort()).toEqual(["a", "b", "c", "d"]);
});

test("right-clicking a selected row acts on the selection and an unselected row acts alone", () => {
	const selected = new Set(["d", "b"]);
	expect(contextTargets(selected, keys, "d")).toEqual(["b", "d"]);
	expect(contextTargets(selected, keys, "e")).toEqual(["e"]);
});

test("number keys map to statuses in order", () => {
	const names = ["New", "Reviewed", "Escalated", "Dismissed"];
	expect(statusShortcut("2", names)).toBe("Reviewed");
	expect(statusShortcut("4", names)).toBe("Dismissed");
	expect(statusShortcut("5", names)).toBeUndefined();
	expect(statusShortcut("0", names)).toBeUndefined();
	expect(statusShortcut("a", names)).toBeUndefined();
});

test("arrow focus starts at an edge, moves one row and stops at the ends", () => {
	expect(stepFocus(keys, undefined, 1)).toBe("a");
	expect(stepFocus(keys, undefined, -1)).toBe("e");
	expect(stepFocus(keys, "b", 1)).toBe("c");
	expect(stepFocus(keys, "b", -1)).toBe("a");
	expect(stepFocus(keys, "a", -1)).toBe("a");
	expect(stepFocus(keys, "e", 1)).toBe("e");
	expect(stepFocus(keys, "gone", 1)).toBe("a");
	expect(stepFocus([], "a", 1)).toBeUndefined();
});

test("csv quotes commas, quotes and line breaks and tsv flattens tabs", () => {
	expect(toCsv(["Name", "Note"], [["a,b", 'say "hi"'], ["x\ny", "plain"]])).toBe('Name,Note\r\n"a,b","say ""hi"""\r\n"x\ny",plain');
	expect(toTsv([["a\tb", "c"], ["d", "e\nf"]])).toBe("a b\tc\nd\te f");
});

test("hiding a column twice shows it again", () => {
	expect(toggleHidden([], "city")).toEqual(["city"]);
	expect(toggleHidden(["city", "age"], "city")).toEqual(["age"]);
});

test("column order keeps known columns in saved order and moves visible columns across hidden ones", () => {
	const all = ["role", "country", "city", "notes"];
	expect(orderColumns(all, ["city", "gone", "role", "city"])).toEqual(["city", "role", "country", "notes"]);
	expect(moveColumn(all, [], [], "country", -1)).toEqual(["country", "role", "city", "notes"]);
	expect(moveColumn(all, [], [], "role", -1)).toEqual(["role", "country", "city", "notes"]);
	expect(moveColumn(all, [], [], "notes", 1)).toEqual(["role", "country", "city", "notes"]);
	expect(moveColumn(all, [], ["country"], "city", -1)).toEqual(["city", "country", "role", "notes"]);
	expect(dropColumn(all, [], "role", "notes")).toEqual(["country", "city", "notes", "role"]);
	expect(dropColumn(all, ["notes", "role"], "notes", "country")).toEqual(["role", "country", "notes", "city"]);
	expect(dropColumn(all, [], "role", "role")).toEqual(all);
	expect(dropColumn(all, [], "unknown", "role")).toEqual(all);
});

test("copy reports success only after the clipboard write resolves", async () => {
	const written: string[] = [];
	expect(await copyResult(async (t) => void written.push(t), "a\tb", 2)).toBe("Copied 2 rows");
	expect(written).toEqual(["a\tb"]);
	expect(await copyResult(async () => void 0, "x", 1)).toBe("Copied 1 row");
	expect(await copyResult(async () => Promise.reject(new Error("denied")), "x", 3)).toBe("Could not copy 3 rows: clipboard blocked");
	expect(
		await copyResult(() => {
			throw new Error("sync");
		}, "x", 1),
	).toBe("Could not copy 1 row: clipboard blocked");
	expect(await copyResult(undefined, "x", 1)).toBe("Could not copy 1 row: clipboard unavailable");
});

test("the export file name drops path and control characters and never ends up empty", () => {
	expect(csvFileName("Inv people sheet")).toBe("Inv people sheet.csv");
	expect(csvFileName("Q3/Q4 review: north\\south")).toBe("Q3 Q4 review north south.csv");
	expect(csvFileName('bad "name" <v1>|x?')).toBe("bad name v1 x.csv");
	expect(csvFileName("../../etc/passwd")).toBe("etc passwd.csv");
	expect(csvFileName("   ")).toBe("sheet.csv");
	expect(csvFileName("a".repeat(400))).toBe(`${"a".repeat(120)}.csv`);
	expect(csvFileName("tabs\tand\nnewlines")).toBe("tabs and newlines.csv");
});

test("csv prefixes cells a spreadsheet would run as a formula", () => {
	expect(toCsv(["v"], [["=1+1"], ["+x"], ["-y"], ["@cmd"], ["ok"], ["-12"], ["-3.5"], ["+7"]])).toBe("v\r\n'=1+1\r\n'+x\r\n'-y\r\n'@cmd\r\nok\r\n-12\r\n-3.5\r\n+7");
	expect(toCsv(["v"], [['=HYPERLINK("a,b")']])).toBe('v\r\n"\'=HYPERLINK(""a,b"")"');
});

test("home, end and page keys jump the focused row and clamp at the ends", () => {
	expect(navTarget(keys, "c", "Home", 2)).toBe("a");
	expect(navTarget(keys, "c", "End", 2)).toBe("e");
	expect(navTarget(keys, "a", "PageDown", 2)).toBe("c");
	expect(navTarget(keys, "d", "PageDown", 2)).toBe("e");
	expect(navTarget(keys, "d", "PageUp", 2)).toBe("b");
	expect(navTarget(keys, "b", "PageUp", 0)).toBe("a");
	expect(navTarget(keys, "b", "ArrowDown", 2)).toBe("c");
	expect(navTarget(keys, "b", "x", 2)).toBeUndefined();
	expect(navTarget([], "a", "Home", 2)).toBeUndefined();
});
