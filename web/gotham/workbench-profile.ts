export const stepLabels = ["Link a source object", "Add a summary", "Verify details", "Get approval"];

export type Requirement = { id: string; label: string };
export type PropertySelection = { objectType: string; keys: string[] };
export type ProfileTab = { id: string; label: string } & (
	| { kind: "checklist" | "links" | "activity" }
	| { kind: "properties"; selection?: PropertySelection }
);
export type BoardProfile = { version: 1; tabs: ProfileTab[]; checklist: Requirement[] };

export const panelLabels = { checklist: "Checklist", properties: "Profile", links: "Links", activity: "Activity" } as const;

export const defaultProfile: BoardProfile = {
	version: 1,
	tabs: [
		{ id: "checklist", kind: "checklist", label: "Checklist" },
		{ id: "profile", kind: "properties", label: "Profile" },
		{ id: "links", kind: "links", label: "Links" },
		{ id: "activity", kind: "activity", label: "Activity" },
	],
	checklist: stepLabels.map((label, index) => ({ id: `default-${index}`, label })),
};

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const nonBlank = (value: unknown): value is string => typeof value === "string" && !!value.trim();
const labeled = (value: unknown): value is Record<string, unknown> & Requirement => record(value) && typeof value.id === "string" && /^[a-zA-Z0-9_-]+$/.test(value.id) && nonBlank(value.label);
const unique = <T>(values: T[]) => new Set(values).size === values.length;

const validTab = (tab: unknown): tab is ProfileTab => {
	if (!labeled(tab)) return false;
	if (tab.kind === "checklist" || tab.kind === "links" || tab.kind === "activity") return true;
	if (tab.kind !== "properties") return false;
	const selection = tab.selection;
	return selection === undefined || (record(selection) && nonBlank(selection.objectType) && Array.isArray(selection.keys) && selection.keys.length > 0 && selection.keys.every((key) => nonBlank(key) && !key.startsWith("__")) && unique(selection.keys));
};

export const readBoardProfile = (value: unknown): BoardProfile | undefined => {
	if (!record(value) || value.version !== 1 || !Array.isArray(value.tabs) || !value.tabs.length || !value.tabs.every(validTab) || !Array.isArray(value.checklist) || !value.checklist.every(labeled)) return undefined;
	const { tabs, checklist } = value;
	if (!unique(tabs.map((tab) => tab.id)) || !unique(tabs.filter((tab) => tab.kind !== "properties").map((tab) => tab.kind)) || !unique(checklist.map((step) => step.id))) return undefined;
	return { version: 1, tabs, checklist };
};

export const remapChecks = (checks: boolean[], before: Requirement[], after: Requirement[]) => {
	const completed = new Set(before.filter((_, index) => checks[index] === true).map((step) => step.id));
	return after.map((step) => completed.has(step.id));
};
