export const selectResult = (current: ReadonlySet<number>, row: number, anchor: number | undefined, toggle: boolean, range: boolean) => {
	if (range && anchor !== undefined) {
		const first = Math.min(row, anchor);
		const length = Math.abs(row - anchor) + 1;
		return new Set([...(toggle ? current : []), ...Array.from({ length }, (_, i) => first + i)]);
	}
	if (!toggle) return new Set([row]);
	const next = new Set(current);
	if (!next.delete(row)) next.add(row);
	return next;
};
