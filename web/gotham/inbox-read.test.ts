import { expect, test } from "bun:test";
import { archiveChange, inboxRead, unreadCursor } from "./inbox-read";

const at = "2024-06-01T12:00:00Z";
const firstVisit = "2024-06-01T13:00:00Z";
const laterVisit = "2024-06-01T14:00:00Z";

test("mark unread applies to the last visit, not a later visit to Chat", () => {
	expect(inboxRead(at, firstVisit)).toBe(true);
	const saved = { read: false, ...unreadCursor(false, firstVisit) };
	expect(inboxRead(at, firstVisit, saved)).toBe(false);
	expect(inboxRead(at, laterVisit, saved)).toBe(true);
});

test("restoring an archived unread alert preserves its read flag", () => {
	const archived = { archived: true, read: false };
	const restored = { ...archived, ...archiveChange(archived.archived) };
	expect(restored).toEqual({ archived: false, read: false });
	expect({ ...restored, ...archiveChange(restored.archived) }).toEqual({ archived: true, read: true });
});

test("star state alone does not override Chat or read new messages", () => {
	const saved = { starred: true, ...unreadCursor(undefined, firstVisit) };
	expect(inboxRead(at, firstVisit, saved)).toBe(true);
	expect(inboxRead(laterVisit, firstVisit, saved)).toBe(false);
	expect(inboxRead(at, undefined, { read: true })).toBe(true);
});
