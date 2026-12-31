import { describe, expect, test } from "bun:test";
import { drawingKeyAction, escapeMapAction, isComposingKey, isSaveShortcut, isSearchShortcut, nextDrawingTool } from "../../web/gotham/gaia-drawing";

describe("Gaia drawing shortcuts", () => {
	test("switches tools from the menu and toggles an active tool back to selection", () => {
		expect(nextDrawingTool("line", "polygon")).toBe("polygon");
		expect(nextDrawingTool("polygon", "polygon")).toBe("select");
		expect(nextDrawingTool("line", "select")).toBe("select");
	});
	test("finishes measured paths only after two vertices", () => {
		expect(drawingKeyAction("Enter", null, "measure", 1)).toBeUndefined();
		expect(drawingKeyAction("Enter", null, "measure", 2)).toBe("finish");
	});
	test("finishes only complete lines and polygons", () => {
		expect(drawingKeyAction("Enter", null, "line", 1)).toBeUndefined();
		expect(drawingKeyAction("Enter", null, "line", 2)).toBe("finish");
		expect(drawingKeyAction("Enter", null, "polygon", 2)).toBeUndefined();
		expect(drawingKeyAction("Enter", null, "polygon", 3)).toBe("finish");
		expect(drawingKeyAction("Enter", null, "select", 3)).toBeUndefined();
	});
	test("undoes vertices and cancels a drawing without stealing unrelated shortcuts", () => {
		expect(drawingKeyAction("Backspace", null, "line", 2)).toBe("undo");
		expect(drawingKeyAction("Backspace", null, "line", 0)).toBeUndefined();
		expect(drawingKeyAction("Escape", null, "measure", 2)).toBe("cancel");
		expect(drawingKeyAction("Escape", null, "select", 0)).toBeUndefined();
	});
});

describe("Gaia escape ladder", () => {
	test("cancels a draft before leaving the tool", () => {
		expect(escapeMapAction(null, "polygon", 2, true)).toBe("cancel");
		expect(escapeMapAction(null, "measure", 1, false)).toBe("cancel");
	});
	test("leaves an armed tool before clearing the selection", () => {
		expect(escapeMapAction(null, "point", 0, true)).toBe("tool");
		expect(escapeMapAction(null, "polygon", 0, false)).toBe("tool");
	});
	test("clears the selection only when no tool is armed", () => {
		expect(escapeMapAction(null, "select", 0, true)).toBe("deselect");
		expect(escapeMapAction(null, "select", 0, false)).toBeUndefined();
	});
});

describe("Gaia save shortcut", () => {
	const press = (over: Record<string, unknown> = {}) => ({ key: "s", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, repeat: false, isComposing: false, keyCode: 0, ...over });
	test("accepts Ctrl or Cmd with S", () => {
		expect(isSaveShortcut(press())).toBe(true);
		expect(isSaveShortcut(press({ ctrlKey: false, metaKey: true, key: "S" }))).toBe(true);
	});
	test("ignores plain S, other modifiers, repeats and handled events", () => {
		expect(isSaveShortcut(press({ ctrlKey: false }))).toBe(false);
		expect(isSaveShortcut(press({ shiftKey: true }))).toBe(false);
		expect(isSaveShortcut(press({ altKey: true }))).toBe(false);
		expect(isSaveShortcut(press({ repeat: true }))).toBe(false);
		expect(isSaveShortcut(press({ defaultPrevented: true }))).toBe(false);
		expect(isSaveShortcut(press({ key: "a" }))).toBe(false);
		expect(isSaveShortcut(press({ isComposing: true }))).toBe(false);
		expect(isSaveShortcut(press({ keyCode: 229 }))).toBe(false);
	});
});

describe("Gaia search focus shortcut", () => {
	const press = (over: Record<string, unknown> = {}) => ({ key: "/", ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, target: null, isComposing: false, keyCode: 0, ...over });
	test("accepts a plain slash outside any field", () => {
		expect(isSearchShortcut(press())).toBe(true);
	});
	test("ignores modified slashes and events already handled", () => {
		expect(isSearchShortcut(press({ ctrlKey: true }))).toBe(false);
		expect(isSearchShortcut(press({ metaKey: true }))).toBe(false);
		expect(isSearchShortcut(press({ altKey: true }))).toBe(false);
		expect(isSearchShortcut(press({ defaultPrevented: true }))).toBe(false);
		expect(isSearchShortcut(press({ key: "a" }))).toBe(false);
		expect(isSearchShortcut(press({ isComposing: true }))).toBe(false);
		expect(isSearchShortcut(press({ keyCode: 229 }))).toBe(false);
	});
	test("treats composing and keyCode 229 key events as input method keys", () => {
		expect(isComposingKey({ isComposing: true, keyCode: 27 })).toBe(true);
		expect(isComposingKey({ isComposing: false, keyCode: 229 })).toBe(true);
		expect(isComposingKey({ isComposing: false, keyCode: 27 })).toBe(false);
	});
});
