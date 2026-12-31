import { expect, test } from "bun:test";
import { badgeInk } from "../../web/gotham/badge-ink";

test("chooses badge ink for short and long hex colors and preserves the non-hex fallback", () => {
	for (const [background, ink] of [
		["#FFF", "#1c2127"],
		["#ffffff", "#1c2127"],
		["#123", "#fff"],
		["#112233", "#fff"],
		["#757575", "#fff"],
		["#767676", "#1c2127"],
		["transparent", "#fff"],
		["#ggg", "#fff"],
	]) expect(badgeInk(background)).toBe(ink);
});
