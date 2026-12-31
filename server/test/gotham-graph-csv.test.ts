import { expect, test } from "bun:test";
import { graphCsvCell } from "../../web/gotham/graph-csv";

test("csv cells quote commas, quotes and line breaks only when needed", () => {
	expect(graphCsvCell("Boston")).toBe("Boston");
	expect(graphCsvCell("Boston, MA")).toBe('"Boston, MA"');
	expect(graphCsvCell('The "Hub"')).toBe('"The ""Hub"""');
	expect(graphCsvCell("North\nEast")).toBe('"North\nEast"');
	expect(graphCsvCell("North\r\nEast")).toBe('"North\r\nEast"');
});
