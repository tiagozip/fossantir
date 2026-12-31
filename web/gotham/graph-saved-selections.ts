export type SavedSelection = { id: string; name: string; color: string; ids: string[] };

export const savedSelectionPalette = ["#D1980B", "#CD4246", "#4C90F0", "#32A467", "#9D3F9D", "#C87619", "#147EB3", "#AC2F33"];

export const nextSavedSelectionColor = (existing: SavedSelection[]) => {
	const used = new Set(existing.map((selection) => selection.color));
	return savedSelectionPalette.find((color) => !used.has(color)) ?? savedSelectionPalette[existing.length % savedSelectionPalette.length];
};

export const defaultSavedSelectionName = (existing: SavedSelection[]) => {
	let index = existing.length + 1;
	const names = new Set(existing.map((selection) => selection.name));
	while (names.has(`Selection ${index}`)) index += 1;
	return `Selection ${index}`;
};

export const createSavedSelection = (existing: SavedSelection[], ids: Iterable<string>) => ({
	id: `sel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
	name: defaultSavedSelectionName(existing),
	color: nextSavedSelectionColor(existing),
	ids: [...new Set(ids)],
});

export const selectionBorderColors = (selections: SavedSelection[], hiddenBorders: ReadonlySet<string>, nodeId: string) =>
	selections.filter((selection) => !hiddenBorders.has(selection.id) && selection.ids.includes(nodeId)).map((selection) => selection.color).slice(0, 3);

export const selectionBorderSegments = (colors: string[], perimeter: number) =>
	colors.map((color, index) => ({ color, dash: `${perimeter / colors.length} ${perimeter - perimeter / colors.length}`, offset: index === 0 ? 0 : -(index * perimeter) / colors.length }));

export const withMembersAdded = (selection: SavedSelection, ids: Iterable<string>): SavedSelection => ({ ...selection, ids: [...new Set([...selection.ids, ...ids])] });

export const withMembersRemoved = (selection: SavedSelection, ids: Iterable<string>): SavedSelection => {
	const drop = new Set(ids);
	return { ...selection, ids: selection.ids.filter((id) => !drop.has(id)) };
};
