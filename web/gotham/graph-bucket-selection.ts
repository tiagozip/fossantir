export const selectBucket = (current: ReadonlySet<string>, ids: string[], additive: boolean) => {
	if (!additive) return new Set(ids);
	const next = new Set(current);
	const remove = ids.every((id) => current.has(id));
	for (const id of ids) {
		if (remove) next.delete(id);
		else next.add(id);
	}
	return next;
};
