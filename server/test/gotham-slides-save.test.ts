import { expect, test } from "bun:test";
import { createSlideAutosave } from "../../web/gotham/slides-save";

test("autosave keeps pending edits per deck", async () => {
	const writes: { id: string; value: string }[] = [];
	const saves = createSlideAutosave(async (next: { id: string; value: string }) => { writes.push(next); }, 10);
	saves.schedule({ id: "a", value: "first" });
	saves.schedule({ id: "b", value: "second" });
	saves.schedule({ id: "a", value: "latest" });
	await Bun.sleep(30);
	expect(writes.sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: "a", value: "latest" }, { id: "b", value: "second" }]);
});

test("immediate saves serialize behind an active write and supersede the pending timer", async () => {
	const first = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const writes: string[] = [];
	const saves = createSlideAutosave(async (next: { id: string; value: string }) => {
		writes.push(next.value);
		if (next.value === "old") { entered.resolve(); await first.promise; }
	}, 10);
	saves.schedule({ id: "a", value: "old" });
	await entered.promise;
	saves.schedule({ id: "a", value: "pending" });
	const last = saves.flush({ id: "a", value: "latest" });
	expect(writes).toEqual(["old"]);
	expect(saves.hasPendingWrite("a")).toBe(true);
	expect(saves.hasPendingWrite("b")).toBe(false);
	first.resolve();
	await last;
	await Bun.sleep(20);
	expect(writes).toEqual(["old", "latest"]);
	expect(saves.hasPendingWrite("a")).toBe(false);
});

test("export reuses the identical pending save and propagates its failure", async () => {
	for (const fail of [false, true]) {
		const release = Promise.withResolvers<void>();
		const entered = Promise.withResolvers<void>();
		const writes: string[] = [];
		const saves = createSlideAutosave(async (next: { id: string; value: string }) => {
			writes.push(next.value);
			entered.resolve();
			await release.promise;
			if (fail) throw new Error("unavailable");
		});
		const pending = saves.flush({ id: "a", value: "same" });
		await entered.promise;
		const exporting = saves.flush({ id: "a", value: "same" }, (next) => next.value === "same");
		expect(exporting).toBe(pending);
		const results = Promise.allSettled([pending, exporting]);
		release.resolve();
		expect((await results).map(({ status }) => status)).toEqual(fail ? ["rejected", "rejected"] : ["fulfilled", "fulfilled"]);
		expect(writes).toEqual(["same"]);
	}
});

test("export compares the last queued save, not an earlier identical active save", async () => {
	const release = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const writes: string[] = [];
	const saves = createSlideAutosave(async (next: { id: string; value: string }) => {
		writes.push(next.value);
		entered.resolve();
		await release.promise;
	});
	const first = saves.flush({ id: "a", value: "original" });
	await entered.promise;
	const intermediate = saves.flush({ id: "a", value: "intermediate" });
	const exporting = saves.flush({ id: "a", value: "original" }, (next) => next.value === "original");
	expect(exporting).not.toBe(first);
	release.resolve();
	await Promise.all([first, intermediate, exporting]);
	expect(writes).toEqual(["original", "intermediate", "original"]);
});

test("deleting a deck cancels its pending write", async () => {
	const writes: string[] = [];
	const saves = createSlideAutosave(async (next: { id: string }) => { writes.push(next.id); }, 10);
	saves.schedule({ id: "a" });
	saves.cancel("a");
	await Bun.sleep(20);
	expect(writes).toEqual([]);
});
