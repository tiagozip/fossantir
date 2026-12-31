import { isDeepStrictEqual as equal } from "node:util";

type Entry = Record<string, unknown>;

export type Configuration = {
	fullWidthView: boolean | null;
	hideActionMenu?: boolean | null;
	tabs: Entry[];
	panels: Entry[];
	objectSetPanels: Entry[];
	hubConfiguration?: Entry;
};

const hasEntries = (value: unknown): value is Entry[] =>
	Array.isArray(value) && value.every((entry) => entry && typeof entry === "object");

export const isConfiguration = (value: unknown): value is Configuration => {
	const config = value as Partial<Configuration> | undefined;
	return hasEntries(config?.tabs) && hasEntries(config?.panels) && hasEntries(config?.objectSetPanels);
};

export const conflictFormat = (config: Configuration): Configuration => ({
	...config,
	tabs: config.tabs.map((tab) => {
		const { content, metadata, ...fields } = tab;
		if (!content || typeof content !== "object")
			return { sections: [], ...tab };
		const wrapped = content as {
			sectionList?: { sections: Entry[]; layout?: unknown };
			singleSection?: { section: Entry };
		};
		return {
			...fields,
			...(metadata as Entry),
			sections: wrapped.sectionList?.sections ?? (wrapped.singleSection ? [wrapped.singleSection.section] : []),
			layout: wrapped.sectionList?.layout ?? null,
		};
	}),
});

const byId = (entries: Entry[]) => new Map(entries.map((entry) => [entry.id, entry]));

export const mergeConfig = (base: Configuration, latest: Configuration, edited: Configuration): Configuration => {
	const before = byId(base.tabs);
	const after = byId(edited.tabs);
	const merged = byId(latest.tabs);
	for (const id of before.keys()) if (!after.has(id)) merged.delete(id);
	for (const [id, tab] of after) if (!equal(tab, before.get(id))) merged.set(id, tab);
	const choose = <T>(original: T, current: T, edit: T) => equal(original, edit) ? current : edit;
	const orderChanged = !equal([...before.keys()].filter((id) => after.has(id)), [...after.keys()].filter((id) => before.has(id)));
	const ids = orderChanged ? new Set([...after.keys(), ...merged.keys()]) : merged.keys();
	return {
		fullWidthView: choose(base.fullWidthView, latest.fullWidthView, edited.fullWidthView),
		hideActionMenu: choose(base.hideActionMenu, latest.hideActionMenu, edited.hideActionMenu),
		tabs: [...ids].flatMap((id) => {
			const tab = merged.get(id);
			return tab ? [tab] : [];
		}),
		panels: choose(base.panels, latest.panels, edited.panels),
		objectSetPanels: choose(base.objectSetPanels, latest.objectSetPanels, edited.objectSetPanels),
		hubConfiguration: choose(base.hubConfiguration, latest.hubConfiguration, edited.hubConfiguration),
	};
};

const delta = (before: unknown, after: unknown) => {
	if (equal(before ?? null, after ?? null)) return { type: "unchanged", unchanged: {} };
	if (after == null) return { type: "deleted", deleted: {} };
	return { type: "changed", changed: after };
};

const listDiff = <T>(before: Entry[], after: Entry[], kind: string, updateEntry: (before: Entry, after: Entry) => T) => {
	const indexed = byId(before);
	const afterById = byId(after);
	const add = after.flatMap((entry, position) => indexed.has(entry.id) ? [] : [{ [kind]: entry, position }]);
	const update = after.flatMap((entry, position) => {
		const original = indexed.get(entry.id);
		if (!original || (equal(original, entry) && before[position]?.id === entry.id)) return [];
		return [{ id: entry.id, position, ...updateEntry(original, entry) }];
	});
	const remove = before.filter((entry) => !afterById.has(entry.id)).map((entry) => entry.id);
	return { ...(add.length && { add }), ...(update.length && { update }), ...(remove.length && { remove }) };
};

const sectionsOf = (tab: Entry) => hasEntries(tab.sections) ? tab.sections : [];

export const configDiff = (before: Configuration, after: Configuration) => ({
	fullWidthView: equal(before.fullWidthView, after.fullWidthView) ? undefined : after.fullWidthView,
	tabs: listDiff(before.tabs, after.tabs, "tab", (original, edited) => ({
		title: equal(original.title, edited.title) ? undefined : edited.title,
		shows: delta(original.shows, edited.shows),
		layout: delta(original.layout, edited.layout),
		filterSet: delta(original.filterSet, edited.filterSet),
		visibilityCondition: delta(original.visibilityCondition, edited.visibilityCondition),
		sections: listDiff(sectionsOf(original), sectionsOf(edited), "section", (oldSection, newSection) => ({
			config: newSection.config,
			configVersion: newSection.configVersion,
			sizing: newSection.sizing ?? {},
			layout: delta(oldSection.layout, newSection.layout),
			frameType: delta(oldSection.frameType, newSection.frameType),
		})),
	})),
});
