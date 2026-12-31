import { isMapDay } from "./gaia-date";

export type SavedFilters = { range?: [string, string]; days?: [string, string]; facets: Record<string, string[]> };

const dateRange = (value: unknown): [string, string] | undefined => {
	if (!Array.isArray(value) || value.length !== 2 || value.some((item) => typeof item !== "string")) return;
	const [start, end] = value as [string, string];
	return isMapDay(start) && isMapDay(end) && start <= end ? [start, end] : undefined;
};

export const restoreSavedFilters = (value: unknown): SavedFilters => {
	if (!value || typeof value !== "object") return { facets: {} };
	const raw = value as Record<string, unknown>;
	const facets = raw.facets && typeof raw.facets === "object" && !Array.isArray(raw.facets)
		? Object.fromEntries(Object.entries(raw.facets as Record<string, unknown>).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every((item) => typeof item === "string")))
		: {};
	return { range: dateRange(raw.range), days: dateRange(raw.days), facets };
};
