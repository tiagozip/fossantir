import { expect, test } from "bun:test";
import { legibleGlyphColor } from "../../web/gotham/workbench-ink";

const lum = (hex: string) => {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
};
const ratio = (a: string, b: string) => {
	const x = lum(a);
	const y = lum(b);
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

test("Workbench card glyph colours keep 3:1 against the tile and leave legible colours alone", () => {
	for (const color of ["#32A467", "#4C90F0", "#68C1EE", "#72CA9B", "#8F99A8", "#BDADFF", "#C87619", "#D1980B", "#E76A6E"]) expect(legibleGlyphColor(color)).toBe(color);
	for (const color of ["#2D72D2", "#CD4246", "#238551", "#1C6E42", "#5F6B7C", "#000000", "#383e47"]) {
		const out = legibleGlyphColor(color);
		expect(out).not.toBe(color);
		expect(ratio(out, "#383e47")).toBeGreaterThanOrEqual(3);
	}
	expect(legibleGlyphColor("var(--x)")).toBe("var(--x)");
	expect(legibleGlyphColor("#abc")).toBe("#abc");
	const link = legibleGlyphColor("#1C6E42", "#2f343c");
	expect(link).not.toBe("#1C6E42");
	expect(ratio(link, "#2f343c")).toBeGreaterThanOrEqual(3);
	expect(legibleGlyphColor("#4C90F0", "#2f343c")).toBe("#4C90F0");
});
