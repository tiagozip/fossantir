export type ActivityAction = "move" | "priority" | "assignment" | "requirement";
export type ActivityField = "stage" | "priority" | "assignee" | "requirement";
export type ActivityValue = string | number | boolean | null;
export type ActivityChange = { field: ActivityField; from?: ActivityValue; to?: ActivityValue; fromLabel?: string; toLabel?: string; key?: string; label?: string; automatic?: boolean };
export type ActivityEvent = { id: string; version: 1; at: string; by?: string; action: ActivityAction; changes: ActivityChange[] };
export type LegacyEntry = { at: string; text: string; by?: string; event?: string };
export type ActivityItem = { type: "legacy"; id: string; entry: LegacyEntry } | { type: "event"; id: string; event: ActivityEvent };

export const activityActions: readonly ActivityAction[] = ["move", "priority", "assignment", "requirement"];
export const activityFields: readonly ActivityField[] = ["stage", "priority", "assignee", "requirement"];
export const maxNewEventsPerWrite = 100;
export const maxChangesPerEvent = 8;
const maxText = 200;
const clockSkewMs = 5 * 60_000;

const record = (value: unknown): Record<string, unknown> | undefined => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined);
const text = (value: unknown) => (typeof value === "string" && value.length > 0 && value.length <= maxText ? value : undefined);
const scalar = (value: unknown): ActivityValue | undefined => {
	if (value === null || typeof value === "boolean") return value;
	if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
	return typeof value === "string" && value.length <= maxText ? value : undefined;
};

export const newEvent = (action: ActivityAction, changes: ActivityChange[], at = new Date().toISOString()): ActivityEvent => ({ id: crypto.randomUUID(), version: 1, at, action, changes });

export const recordActivity = <T extends { log: LegacyEntry[]; events?: ActivityEvent[] }>(card: T, action: ActivityAction, changes: ActivityChange[], at = new Date().toISOString()): T => {
	if (!changes.length) return card;
	const event = newEvent(action, changes, at);
	return { ...card, log: [...card.log, ...changes.map((change) => ({ at, text: describeChange(change), event: event.id }))], events: [...(card.events ?? []), event] };
};

export const describeChange = (change: ActivityChange, nameOf: (id: string) => string | undefined = () => undefined) => {
	if (change.field === "stage") return `Moved to ${change.toLabel ?? String(change.to ?? "")}${change.automatic ? " automatically" : ""}`;
	if (change.field === "priority") return `Priority changed to ${String(change.to ?? "")}`;
	if (change.field === "assignee") return typeof change.to === "string" && change.to ? `Assigned to ${nameOf(change.to) ?? change.toLabel ?? change.to}` : "Unassigned";
	return `${change.to ? "Completed" : "Reopened"} "${change.label ?? change.key ?? ""}"`;
};

export const fieldLabel: Record<ActivityField, string> = { stage: "Column", priority: "Priority", assignee: "Assignee", requirement: "Requirement" };

const validValue = (field: ActivityField, value: ActivityValue) => {
	if (field === "stage") return typeof value === "string" && value.length > 0;
	if (field === "priority") return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 9;
	if (field === "assignee") return value === null || typeof value === "string";
	return typeof value === "boolean";
};

const cleanChange = (raw: unknown): ActivityChange | undefined => {
	const input = record(raw);
	if (!input || !activityFields.includes(input.field as ActivityField)) return undefined;
	const change: ActivityChange = { field: input.field as ActivityField };
	for (const name of ["from", "to"] as const) {
		if (!(name in input)) continue;
		const value = scalar(input[name]);
		if (value === undefined) return undefined;
		change[name] = value;
	}
	if (!("to" in change) || !validValue(change.field, change.to as ActivityValue)) return undefined;
	if ("from" in change && !validValue(change.field, change.from as ActivityValue)) return undefined;
	for (const name of ["fromLabel", "toLabel", "key", "label"] as const) {
		if (input[name] === undefined) continue;
		const value = text(input[name]);
		if (value === undefined) return undefined;
		change[name] = value;
	}
	if (change.field === "requirement" && !change.key) return undefined;
	if (input.automatic === true && change.field === "stage") change.automatic = true;
	return change;
};

const cleanEvent = (raw: unknown, me: string, now: number): ActivityEvent | undefined => {
	const input = record(raw);
	const id = text(input?.id);
	if (!input || !id || input.version !== 1 || !activityActions.includes(input.action as ActivityAction) || !Array.isArray(input.changes)) return undefined;
	if (input.changes.length === 0 || input.changes.length > maxChangesPerEvent) return undefined;
	const changes = input.changes.map(cleanChange);
	if (changes.some((change) => !change)) return undefined;
	const claimed = typeof input.at === "string" ? Date.parse(input.at) : Number.NaN;
	const at = Number.isFinite(claimed) && claimed <= now + clockSkewMs ? new Date(claimed).toISOString() : new Date(now).toISOString();
	return { id, version: 1, at, by: me, action: input.action as ActivityAction, changes: changes as ActivityChange[] };
};

export const cleanEvents = (incoming: unknown, prior: unknown, me: string, now = Date.now()): ActivityEvent[] => {
	const kept = Array.isArray(prior) ? (prior as ActivityEvent[]) : [];
	const ids = new Set(kept.map((event) => event.id));
	const added: ActivityEvent[] = [];
	for (const raw of Array.isArray(incoming) ? incoming : []) {
		if (added.length >= maxNewEventsPerWrite) break;
		const event = cleanEvent(raw, me, now);
		if (!event || ids.has(event.id)) continue;
		ids.add(event.id);
		added.push(event);
	}
	return [...kept, ...added];
};

export const activityItems = (card: { log?: LegacyEntry[]; events?: ActivityEvent[] }): ActivityItem[] => {
	const grouped = new Set((card.events ?? []).map((event) => event.id));
	const items: ActivityItem[] = [
		...(card.log ?? []).flatMap((entry, index): ActivityItem[] => (entry.event && grouped.has(entry.event) ? [] : [{ type: "legacy", id: `log:${index}:${entry.at}`, entry }])),
		...(card.events ?? []).map((event): ActivityItem => ({ type: "event", id: event.id, event })),
	];
	const at = (item: ActivityItem) => Date.parse(item.type === "legacy" ? item.entry.at : item.event.at) || 0;
	return items.map((item, index) => ({ item, index })).sort((a, b) => at(a.item) - at(b.item) || a.index - b.index).map(({ item }) => item);
};

export const activityTexts = (card: { log?: LegacyEntry[]; events?: ActivityEvent[] }, nameOf?: (id: string) => string | undefined) =>
	activityItems(card).flatMap((item) => (item.type === "legacy" ? [item.entry.text] : item.event.changes.map((change) => describeChange(change, nameOf))));
