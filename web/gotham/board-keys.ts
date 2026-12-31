import type { KeyboardEvent } from "react";

const keys = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"]);

const cardsIn = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>("[data-card-id]")];

export const moveBoardFocus = (event: KeyboardEvent<HTMLElement>) => {
	if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.defaultPrevented || !keys.has(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
	const current = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-card-id]") : null;
	if (!current) return false;
	const columns = [...event.currentTarget.querySelectorAll<HTMLElement>(":scope > fieldset")];
	const column = current.closest("fieldset.gx-wb-col");
	const at = columns.findIndex((candidate) => candidate === column);
	if (at < 0) return false;
	const here = cardsIn(columns[at]);
	const index = here.indexOf(current);
	let target: HTMLElement | undefined;
	if (event.key === "ArrowDown") target = here[index + 1];
	else if (event.key === "ArrowUp") target = here[index - 1];
	else if (event.key === "Home") target = cardsIn(event.currentTarget)[0];
	else if (event.key === "End") target = cardsIn(event.currentTarget).at(-1);
	else {
		const step = event.key === "ArrowRight" ? 1 : -1;
		const top = current.getBoundingClientRect().top;
		for (let next = at + step; next >= 0 && next < columns.length && !target; next += step) {
			const options = cardsIn(columns[next]);
			target = options.reduce<HTMLElement | undefined>((best, option) => (!best || Math.abs(option.getBoundingClientRect().top - top) < Math.abs(best.getBoundingClientRect().top - top) ? option : best), undefined);
		}
	}
	event.preventDefault();
	target?.focus();
	return true;
};
