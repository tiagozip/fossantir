export const linkedSelection = (
	selected: ReadonlySet<string>,
	edges: { from: string; to: string }[],
	visibleIds: ReadonlySet<string>,
	expand: boolean,
) => {
	const neighbours = new Set<string>();
	for (const edge of edges) {
		if (selected.has(edge.from) && visibleIds.has(edge.to)) neighbours.add(edge.to);
		if (selected.has(edge.to) && visibleIds.has(edge.from)) neighbours.add(edge.from);
	}
	if (!expand) return neighbours;
	const next = new Set(selected);
	for (const id of neighbours) next.add(id);
	return next;
};

type LinkEdge = { from: string; to: string; label?: string };

const neighboursOf = (selected: ReadonlySet<string>, edges: LinkEdge[], visibleIds: ReadonlySet<string>) => {
	const out: { id: string; label: string }[] = [];
	for (const edge of edges) {
		const label = edge.label ?? "";
		if (selected.has(edge.from) && visibleIds.has(edge.to)) out.push({ id: edge.to, label });
		if (selected.has(edge.to) && visibleIds.has(edge.from)) out.push({ id: edge.from, label });
	}
	return out;
};

export const linkedByType = (
	selected: ReadonlySet<string>,
	edges: LinkEdge[],
	visibleIds: ReadonlySet<string>,
	typeOf: (id: string) => string,
) => {
	const groups = new Map<string, Set<string>>();
	for (const { id } of neighboursOf(selected, edges, visibleIds)) {
		const type = typeOf(id);
		groups.set(type, (groups.get(type) ?? new Set()).add(id));
	}
	return [...groups.entries()].map(([type, ids]) => ({ type, ids })).sort((a, b) => a.type.localeCompare(b.type));
};

export const linkedByLabel = (selected: ReadonlySet<string>, edges: LinkEdge[], visibleIds: ReadonlySet<string>) => {
	const groups = new Map<string, Set<string>>();
	for (const { id, label } of neighboursOf(selected, edges, visibleIds)) groups.set(label, (groups.get(label) ?? new Set()).add(id));
	return [...groups.entries()].map(([label, ids]) => ({ label, ids })).sort((a, b) => a.label.localeCompare(b.label));
};
