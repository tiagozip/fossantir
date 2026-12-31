import { describe, expect, test } from "bun:test";
import { mapContextPoint } from "../../web/gotham/gaia-context";

describe("Gaia map context point", () => {
	test("keeps valid coordinates and normalizes wrapped longitude", () => {
		expect(mapContextPoint(4, 52)).toEqual([4, 52]);
		expect(mapContextPoint(364, 52)).toEqual([4, 52]);
		expect(mapContextPoint(-184, 52)).toEqual([176, 52]);
	});
	test("rejects invalid positions before opening operations", () => {
		expect(mapContextPoint(Number.NaN, 0)).toBeUndefined();
		expect(mapContextPoint(0, 91)).toBeUndefined();
	});
});
