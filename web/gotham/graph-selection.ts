export const isGraphContextKey = (key: string, shiftKey: boolean) => key === "ContextMenu" || (key === "F10" && shiftKey);

export const selectGraphNode = (selected: ReadonlySet<string>, id: string, additive: boolean) => {
	if (!additive) return new Set([id]);
	const next = new Set(selected);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	return next;
};

export const browserHref = (obj: { __apiName: string; __primaryKey: unknown }) => `/workspace/browser?object=${encodeURIComponent(`${obj.__apiName}/${obj.__primaryKey}`)}`;

export const isGraphDeleteKey = (key: string) => key === "Delete" || key === "Backspace";

export const isGraphSelectAllKey = (key: string, ctrlKey: boolean, metaKey: boolean) => (ctrlKey || metaKey) && key.toLowerCase() === "a";
