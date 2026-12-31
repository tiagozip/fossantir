import { expect, test } from "bun:test";
import { activityItems, activityTexts, cleanEvents, maxNewEventsPerWrite, recordActivity } from "../../web/gotham/workbench-activity";

const card = { id: "one", log: [{ at: "2026-12-01T12:00:00.000Z", text: "Created", by: "creator" }] };

test("recordActivity groups same-action changes into one event and mirrors them in the legacy log", () => {
	const at = "2026-12-01T12:05:00.000Z";
	const next = recordActivity(card, "requirement", [
		{ field: "requirement", key: "3", label: "Get approval", from: false, to: true },
		{ field: "stage", from: "intake", to: "triage", fromLabel: "Intake", toLabel: "Triage", automatic: true },
	], at);
	expect(next.events).toHaveLength(1);
	const [event] = next.events ?? [];
	expect(event.version).toBe(1);
	expect(event.id).toMatch(/^[0-9a-f-]{36}$/);
	expect(event.changes.map((change) => change.field)).toEqual(["requirement", "stage"]);
	expect(next.log.map((entry) => entry.text)).toEqual(["Created", 'Completed "Get approval"', "Moved to Triage automatically"]);
	expect(next.log.slice(1).every((entry) => entry.event === event.id && entry.at === at)).toBe(true);
	expect(recordActivity(card, "move", [])).toBe(card);
	const items = activityItems(next);
	expect(items.map((item) => item.type)).toEqual(["legacy", "event"]);
	expect(activityTexts(next)).toEqual(["Created", 'Completed "Get approval"', "Moved to Triage automatically"]);
});

test("cleanEvents stamps the writer, keeps stored events immutable and rejects malformed events", () => {
	const now = Date.parse("2026-12-01T12:00:00.000Z");
	const stored = [{ id: "kept", version: 1 as const, at: "2026-12-01T11:00:00.000Z", by: "original", action: "move" as const, changes: [{ field: "stage" as const, from: "intake", to: "triage" }] }];
	const incoming = [
		{ ...stored[0], by: "spoofed", changes: [{ field: "stage", from: "intake", to: "done" }] },
		{ id: "new", version: 1, at: "2026-12-01T11:59:00.000Z", by: "spoofed", action: "priority", changes: [{ field: "priority", from: 1, to: 3, extra: "dropped" }] },
		{ id: "future", version: 1, at: "2030-01-01T00:00:00.000Z", action: "priority", changes: [{ field: "priority", from: 3, to: 2 }] },
		{ id: "bad-version", version: 2, at: "2026-12-01T11:59:00.000Z", action: "priority", changes: [{ field: "priority", to: 2 }] },
		{ id: "bad-field", version: 1, at: "2026-12-01T11:59:00.000Z", action: "priority", changes: [{ field: "title", to: "x" }] },
		{ id: "no-changes", version: 1, at: "2026-12-01T11:59:00.000Z", action: "move", changes: [] },
		{ id: "object-value", version: 1, at: "2026-12-01T11:59:00.000Z", action: "move", changes: [{ field: "stage", to: { nested: true } }] },
		{ id: "new", version: 1, at: "2026-12-01T11:59:00.000Z", action: "priority", changes: [{ field: "priority", to: 4 }] },
	];
	const typed = [
		["priority", true],
		["priority", 2.5],
		["requirement", "false"],
		["assignee", 42],
		["stage", null],
	].map(([field, to], i) => ({ id: `typed-${i}`, version: 1, at: "2026-12-01T11:59:00.000Z", action: "move", changes: [{ field, key: "0", to }] }));
	expect(cleanEvents(typed, [], "writer", now)).toEqual([]);
	expect(cleanEvents([{ id: "no-key", version: 1, at: "2026-12-01T11:59:00.000Z", action: "requirement", changes: [{ field: "requirement", to: true }] }], [], "writer", now)).toEqual([]);
	const out = cleanEvents(incoming, stored, "writer", now);
	expect(out.map((event) => event.id)).toEqual(["kept", "new", "future"]);
	expect(out[0]).toEqual(stored[0]);
	expect(out[1]).toEqual({ id: "new", version: 1, at: "2026-12-01T11:59:00.000Z", by: "writer", action: "priority", changes: [{ field: "priority", from: 1, to: 3 }] });
	expect(out[2].at).toBe("2026-12-01T12:00:00.000Z");
	expect(out[2].by).toBe("writer");
	expect(cleanEvents([], stored, "writer", now)).toEqual(stored);
	const flood = Array.from({ length: maxNewEventsPerWrite + 5 }, (_, i) => ({ id: `e${i}`, version: 1, at: "2026-12-01T11:00:00.000Z", action: "move", changes: [{ field: "stage", to: "triage" }] }));
	expect(cleanEvents(flood, [], "writer", now)).toHaveLength(maxNewEventsPerWrite);
});

test("legacy-only cards keep their flat entries in order", () => {
	const legacy = { log: [{ at: "2026-12-01T12:00:00.000Z", text: "Created" }, { at: "2026-12-01T12:01:00.000Z", text: "Moved to Triage" }] };
	expect(activityItems(legacy).map((item) => item.type)).toEqual(["legacy", "legacy"]);
	expect(activityTexts(legacy)).toEqual(["Created", "Moved to Triage"]);
});
