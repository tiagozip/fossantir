import { expect, test } from "bun:test";
import { isGraphContextKey, selectGraphNode } from "../../web/gotham/graph-selection";

test("selecting a graph node replaces the previous selection", () => {
	const previous = new Set(["person:1", "person:2"]);
	const selected = selectGraphNode(previous, "person:3", false);
	expect([...selected]).toEqual(["person:3"]);
	expect([...previous]).toEqual(["person:1", "person:2"]);
});

test("additive graph selection toggles a node without discarding other nodes", () => {
	const previous = new Set(["person:1"]);
	const added = selectGraphNode(previous, "person:2", true);
	expect([...added]).toEqual(["person:1", "person:2"]);
	expect([...selectGraphNode(added, "person:1", true)]).toEqual(["person:2"]);
	expect([...previous]).toEqual(["person:1"]);
});

test("only the context-menu key or Shift+F10 triggers the node context menu", () => {
	expect(isGraphContextKey("ContextMenu", false)).toBe(true);
	expect(isGraphContextKey("F10", true)).toBe(true);
	expect(isGraphContextKey("F10", false)).toBe(false);
	expect(isGraphContextKey("Enter", true)).toBe(false);
});
