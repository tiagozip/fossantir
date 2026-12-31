export const reorderSlides = <T>(slides: readonly T[], from: number, to: number): T[] => {
	if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= slides.length || to < 0 || to >= slides.length || from === to) return [...slides];
	const next = [...slides];
	const [moved] = next.splice(from, 1);
	next.splice(to, 0, moved);
	return next;
};

export const presentationIndex = (index: number, count: number, key: string, buttonFocused = false): number | undefined => {
	if (buttonFocused && (key === " " || key === "Enter")) return undefined;
	if (key === "ArrowRight" || key === "ArrowDown" || key === "PageDown" || key === " " || key === "Enter") return Math.min(index + 1, count - 1);
	if (key === "ArrowLeft" || key === "ArrowUp" || key === "PageUp" || key === "Backspace") return Math.max(index - 1, 0);
	if (key === "Home") return 0;
	if (key === "End") return Math.max(count - 1, 0);
	return undefined;
};

export type OutlineAction = { type: "select"; to: number } | { type: "move"; to: number } | { type: "delete" } | { type: "duplicate" };

export const outlineAction = (key: string, index: number, count: number, mods: { alt?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean } = {}): OutlineAction | undefined => {
	if (index < 0 || index >= count || mods.shift) return undefined;
	const command = mods.ctrl || mods.meta;
	if (command && !mods.alt) return key.toLowerCase() === "d" ? { type: "duplicate" } : undefined;
	if (command) return undefined;
	const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : key === "ArrowUp" || key === "ArrowLeft" ? -1 : 0;
	if (mods.alt) {
		if (!step) return undefined;
		const to = index + step;
		return to < 0 || to >= count ? undefined : { type: "move", to };
	}
	if (key === "Delete") return { type: "delete" };
	if (step) return { type: "select", to: Math.max(0, Math.min(index + step, count - 1)) };
	if (key === "Home") return { type: "select", to: 0 };
	if (key === "End") return { type: "select", to: count - 1 };
	return undefined;
};
