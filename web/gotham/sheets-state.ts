export type SheetView = "no-types" | "loading" | "error" | "empty" | "no-match" | "no-status" | "rows";

export const sheetView = (input: { loaded: boolean; failed: boolean; total: number; shown: number; statusTab: string; filtering: boolean; noTypes?: boolean }): SheetView => {
	if (input.noTypes) return "no-types";
	if (input.failed) return "error";
	if (!input.loaded) return "loading";
	if (!input.total) return "empty";
	if (input.shown) return "rows";
	if (input.filtering) return "no-match";
	if (input.statusTab !== "all") return "no-status";
	return "no-match";
};

export const saveFailure = (error: unknown) => `Could not save: ${error instanceof Error && error.message ? error.message : "request failed"}`;

export const selectionSummary = (input: { visible: number; hidden: number; rows: number }) => {
	if (!input.visible && !input.hidden) return "Select rows to triage them or send them to another app";
	const shown = `${input.visible} of ${input.rows} rows selected`;
	if (!input.hidden) return shown;
	if (!input.visible) return `${input.hidden} selected ${input.hidden === 1 ? "row is" : "rows are"} hidden by the filters`;
	return `${shown}, ${input.hidden} hidden`;
};

const blank = (value: unknown) => value === null || value === undefined || value === "";

export const compareCells = (a: unknown, b: unknown, dir: 1 | -1) => {
	if (blank(a) || blank(b)) return Number(blank(a)) - Number(blank(b));
	if (typeof a === "number" && typeof b === "number") return (a - b) * dir;
	return String(a).localeCompare(String(b), undefined, { numeric: true }) * dir;
};
