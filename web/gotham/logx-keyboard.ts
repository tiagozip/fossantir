export const activateRow = (key: string, activate: () => void) => {
	if (key !== "Enter" && key !== " ") return false;
	activate();
	return true;
};
const cardKeys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"];
export const cardNeighbor = (card: HTMLElement, key: string) => {
	if (!cardKeys.includes(key)) return undefined;
	const column = card.closest("fieldset");
	if (!column) return undefined;
	const cards = (scope: Element) => Array.from(scope.querySelectorAll<HTMLElement>(".gx-lx-card"));
	const own = cards(column);
	const index = own.indexOf(card);
	if (key === "ArrowUp") return own[index - 1];
	if (key === "ArrowDown") return own[index + 1];
	if (key === "Home") return own[0];
	if (key === "End") return own[own.length - 1];
	const columns = Array.from(column.parentElement?.children ?? []).filter((child) => child.tagName === "FIELDSET");
	const step = key === "ArrowLeft" ? -1 : 1;
	for (let at = columns.indexOf(column) + step; at >= 0 && at < columns.length; at += step) {
		const target = cards(columns[at]);
		if (target.length) return target[Math.min(index, target.length - 1)];
	}
	return undefined;
};
