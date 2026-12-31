import { expect, test } from "bun:test";
import { explorationPathError, listSnapshotError } from "../../web/gotham/explorer-list";
import { cleanExploration } from "../lib/gotham-exploration";

test("saving a dynamic exploration cannot silently drop the last filter step", () => {
	const path = Array.from({ length: 50 }, (_, index) => ({ kind: "keyword", text: String(index) }));
	expect(explorationPathError(path.length)).toBe("");
	expect(cleanExploration({ objectType: "record", path }).path).toEqual(path);
	expect(explorationPathError(path.length + 1)).toContain("50 steps");
});

test("a list accepted by the save dialog fits the stored snapshot at both boundaries", () => {
	const keys = Array.from({ length: 5000 }, (_, i) => String(i).padStart(299, "0"));
	expect(listSnapshotError(keys)).toBe("");
	expect(cleanExploration({ objectType: "record", objects: keys }).objects).toEqual(keys);
	expect(listSnapshotError([...keys, "one more"])).toContain("5,000");
	expect(listSnapshotError(["a".repeat(300)])).toContain("ID");
});
