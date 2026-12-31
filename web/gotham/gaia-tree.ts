export const treeExpansion = (expanded: Set<string>, search: string, collapsedSearch: Set<string>, key: string) => {
	const searching = !!search.trim();
	return searching ? !collapsedSearch.has(key) : expanded.has(key);
};

export const toggleTreeExpansion = (current: Set<string>, key: string) => {
	const next = new Set(current);
	next.has(key) ? next.delete(key) : next.add(key);
	return next;
};
