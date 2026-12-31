import { expect, test } from "bun:test";
import { layerSettingsSignature } from "../../web/gotham/gaia-layer-settings-signature";

test("layer settings signature is canonical and detects actual edits", () => {
	const baseline = layerSettingsSignature({ b: "Harbor", a: "Airport" }, { b: "Cargo" }, new Set(["b", "a"]));
	expect(layerSettingsSignature({ a: "Airport", b: "Harbor" }, { b: "Cargo", c: "" }, new Set(["a", "b"]))).toBe(baseline);
	expect(layerSettingsSignature({ a: "Airport", b: "Harbors" }, { b: "Cargo" }, new Set(["a", "b"]))).not.toBe(baseline);
	expect(layerSettingsSignature({ a: "Airport", b: "Harbor" }, { b: "Cargo updated" }, new Set(["a", "b"]))).not.toBe(baseline);
	expect(layerSettingsSignature({ a: "Airport", b: "Harbor" }, { b: "Cargo" }, new Set(["a"]))).not.toBe(baseline);
});
