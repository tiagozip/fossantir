export type DrawingTool = "select" | "point" | "line" | "polygon" | "measure";

export const nextDrawingTool = (current: DrawingTool, next: DrawingTool): DrawingTool => current === next ? "select" : next;

export const drawingKeyAction = (key: string, target: EventTarget | null, tool: DrawingTool, vertices: number): "cancel" | "undo" | "finish" | undefined => {
	if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, button, a[href], [role=button], [role=menu], [role=dialog], [role=slider], [contenteditable]"))) return;
	if (key === "Escape") return vertices ? "cancel" : undefined;
	if (tool !== "line" && tool !== "polygon" && tool !== "measure") return;
	if (key === "Backspace") return vertices ? "undo" : undefined;
	if (key === "Enter" && vertices >= (tool === "polygon" ? 3 : 2)) return "finish";
};

export const escapeMapAction = (
	target: EventTarget | null,
	tool: DrawingTool,
	vertices: number,
	hasSelection: boolean,
): "cancel" | "tool" | "deselect" | undefined => {
	if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable], [role=dialog]"))) return;
	if (vertices) return "cancel";
	if (tool !== "select") return "tool";
	if (hasSelection) return "deselect";
};

export const isSaveShortcut = (event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "defaultPrevented" | "repeat" | "isComposing" | "keyCode">) =>
	!isComposingKey(event) && !event.defaultPrevented && !event.repeat && !event.altKey && !event.shiftKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s";

export const isSearchShortcut = (event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "defaultPrevented" | "target" | "isComposing" | "keyCode">) => {
	if (isComposingKey(event) || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.key !== "/") return false;
	const target = event.target;
	if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]"))) return false;
	return true;
};

export const isComposingKey = (event: Pick<KeyboardEvent, "isComposing" | "keyCode">) => event.isComposing || event.keyCode === 229;
