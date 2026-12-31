import { expect, test } from "bun:test";
import { annotationWriter } from "../../web/gotham/video-annotation-writer";

const deferred = <T,>() => {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => { resolve = done; });
	return { promise, resolve };
};

test("rapid first tags create once and serialize complete annotation snapshots", async () => {
	const first = deferred<{ id: string }>();
	const writes: { id?: string; notes: string[] }[] = [];
	const saved: string[] = [];
	const writer = annotationWriter<string, { id: string }>(async (notes) => {
		writes.push({ notes });
		return first.promise;
	}, async (id, notes) => {
		writes.push({ id, notes });
		return { id };
	}, (clip) => saved.push(clip.id), () => { throw new Error("Unexpected failure"); });
	const a = writer.save(["Vehicle arrived"]);
	const b = writer.save([...writer.notes(), "Vehicle parked"]);
	expect(writes).toEqual([{ notes: ["Vehicle arrived"] }]);
	first.resolve({ id: "clip" });
	await Promise.all([a, b]);
	expect(writes).toEqual([{ notes: ["Vehicle arrived"] }, { id: "clip", notes: ["Vehicle arrived", "Vehicle parked"] }]);
	expect(saved).toEqual(["clip"]);
});

test("a created clip remains discoverable when a queued update fails", async () => {
	const first = deferred<{ id: string }>();
	const saved: { id: string; selected: boolean }[] = [];
	const writer = annotationWriter<string, { id: string }>(async () => first.promise, async () => { throw new Error("Offline"); }, (clip, selected) => saved.push({ id: clip.id, selected }), () => {});
	const a = writer.save(["Vehicle arrived"]);
	const b = writer.save(["Vehicle arrived", "Vehicle parked"]);
	first.resolve({ id: "clip" });
	await Promise.all([a, b]);
	expect(saved).toEqual([{ id: "clip", selected: false }]);
	expect(writer.status()).toBe("failed");
	writer.open();
	expect(writer.open({ id: "clip" }, ["Vehicle arrived"])).toEqual(["Vehicle arrived", "Vehicle parked"]);
	expect(writer.status()).toBe("failed");
});

test("a background update failure lists the created clip without changing the selected source", async () => {
	const first = deferred<{ id: string }>();
	const saved: { id: string; selected: boolean }[] = [];
	const errors: boolean[] = [];
	const writer = annotationWriter<string, { id: string }>(async () => first.promise, async () => { throw new Error("Offline"); }, (clip, selected) => saved.push({ id: clip.id, selected }), (selected) => errors.push(selected));
	const a = writer.save(["Vehicle arrived"]);
	const b = writer.save(["Vehicle arrived", "Vehicle parked"]);
	writer.open({ id: "other" }, ["Other source"]);
	first.resolve({ id: "clip" });
	await Promise.all([a, b]);
	expect(saved).toEqual([{ id: "clip", selected: false }]);
	expect(errors).toEqual([false]);
	expect(writer.notes()).toEqual(["Other source"]);
	expect(writer.open({ id: "clip" }, ["Vehicle arrived"])).toEqual(["Vehicle arrived", "Vehicle parked"]);
	expect(writer.status()).toBe("failed");
});

test("failed source drafts survive navigation and can be retried", async () => {
	let attempts = 0;
	const writer = annotationWriter<string, { id: string }>(async () => {
		if (++attempts === 1) throw new Error("Offline");
		return { id: "clip" };
	}, async (id) => ({ id }), () => {}, () => {});
	const first = writer.save(["Apron check"]);
	writer.rememberDraft("harbor");
	await first;
	expect(writer.openDraft("north")).toEqual([]);
	expect(writer.openDraft("harbor")).toEqual(["Apron check"]);
	expect(writer.status()).toBe("failed");
	await writer.save(writer.notes());
	expect(writer.status()).toBe("saved");
	expect(writer.openDraft("harbor")).toEqual([]);
});

test("unsaved state includes background failed and pending sessions", async () => {
	const first = deferred<{ id: string }>();
	const writer = annotationWriter<string, { id: string }>(async () => first.promise, async () => { throw new Error("Offline"); }, () => {}, () => {});
	expect(writer.hasUnsaved()).toBe(false);
	const create = writer.save(["Arrived"]);
	writer.rememberDraft("harbor");
	writer.openDraft("north");
	expect(writer.hasUnsaved()).toBe(true);
	first.resolve({ id: "clip" });
	await create;
	expect(writer.hasUnsaved()).toBe(false);
	writer.open({ id: "clip" }, ["Arrived"]);
	await writer.save(["Arrived", "Parked"]);
	writer.openDraft("north");
	expect(writer.hasUnsaved()).toBe(true);
});

test("a source draft remains linked to its clip while a queued update is pending", async () => {
	const first = deferred<{ id: string }>();
	const second = deferred<{ id: string }>();
	const writer = annotationWriter<string, { id: string }>(async () => first.promise, async () => second.promise, () => {}, () => {});
	const a = writer.save(["Arrived"]);
	writer.rememberDraft("harbor");
	const b = writer.save(["Arrived", "Parked"]);
	writer.openDraft("north");
	first.resolve({ id: "clip" });
	await a;
	expect(writer.openDraft("harbor")).toEqual(["Arrived", "Parked"]);
	expect(writer.status()).toBe("saving");
	second.resolve({ id: "clip" });
	await b;
	expect(writer.openDraft("harbor")).toEqual([]);
});

test("opening a different source preserves background writes without selecting their clip", async () => {
	const first = deferred<{ id: string }>();
	const writes: string[][] = [];
	const saved: { id: string; selected: boolean }[] = [];
	const writer = annotationWriter<string, { id: string }>(async (notes) => { writes.push(notes); return first.promise; }, async (id, notes) => { writes.push(notes); return { id }; }, (clip, selected) => saved.push({ id: clip.id, selected }), () => {});
	const a = writer.save(["Old source"]);
	const b = writer.save(["Old source", "Queued note"]);
	writer.open({ id: "new-clip" }, ["New source"]);
	first.resolve({ id: "old-clip" });
	await Promise.all([a, b]);
	expect(saved).toEqual([{ id: "old-clip", selected: false }]);
	expect(writes).toEqual([["Old source"], ["Old source", "Queued note"]]);
	expect(writer.notes()).toEqual(["New source"]);
	await writer.save(["New source", "Inspection"]);
	expect(saved.at(-1)).toEqual({ id: "new-clip", selected: true });
});

test("reopening a clip retains its pending snapshot and serializes writes by clip identity", async () => {
	const held = deferred<{ id: string }>();
	const writes: string[][] = [];
	const writer = annotationWriter<string, { id: string }>(async () => ({ id: "new" }), async (id, notes) => {
		writes.push(notes);
		return writes.length === 1 ? held.promise : { id };
	}, () => {}, () => {});
	writer.open({ id: "a" }, []);
	const first = writer.save(["First note"]);
	writer.open({ id: "b" }, []);
	expect(writer.open({ id: "a" }, [])).toEqual(["First note"]);
	const second = writer.save([...writer.notes(), "Second note"]);
	expect(writes).toEqual([["First note"]]);
	held.resolve({ id: "a" });
	await Promise.all([first, second]);
	expect(writes).toEqual([["First note"], ["First note", "Second note"]]);
});

test("stale clip loads cannot replace a completed local write but newer remote edits can", async () => {
	const writer = annotationWriter<string, { id: string; updatedAt: string }>(async () => ({ id: "a", updatedAt: "2026-01-01T00:00:02Z" }), async (id) => ({ id, updatedAt: "2026-01-01T00:00:02Z" }), () => {}, () => {});
	writer.open({ id: "a", updatedAt: "2026-01-01T00:00:01Z" }, ["Initial"]);
	await writer.save(["Initial", "Saved tag"]);
	writer.open({ id: "b", updatedAt: "2026-01-01T00:00:01Z" }, []);
	expect(writer.open({ id: "a", updatedAt: "2026-01-01T00:00:01Z" }, ["Initial"])).toEqual(["Initial", "Saved tag"]);
	expect(writer.open({ id: "a", updatedAt: "2026-01-01T00:00:03Z" }, ["Remote edit"])).toEqual(["Remote edit"]);
});

test("a failed save reports its status when the clip is reopened", async () => {
	const writer = annotationWriter<string, { id: string }>(async () => ({ id: "a" }), async () => { throw new Error("Offline"); }, () => {}, () => {});
	writer.open({ id: "a" }, ["Saved"]);
	await writer.save(["Saved", "Unsaved"]);
	writer.open({ id: "b" }, []);
	expect(writer.open({ id: "a" }, ["Saved"])).toEqual(["Saved", "Unsaved"]);
	expect(writer.status()).toBe("failed");
});

test("a failed first save retains notes and a retry creates the complete snapshot", async () => {
	let attempts = 0;
	let errors = 0;
	const snapshots: string[][] = [];
	const writer = annotationWriter<string, { id: string }>(async (notes) => {
		snapshots.push(notes);
		if (++attempts === 1) throw new Error("Offline");
		return { id: "clip" };
	}, async (id) => ({ id }), () => {}, () => { errors++; });
	await writer.save(["Inspection"]);
	expect(errors).toBe(1);
	expect(writer.notes()).toEqual(["Inspection"]);
	await writer.save(writer.notes());
	expect(snapshots).toEqual([["Inspection"], ["Inspection"]]);
});
