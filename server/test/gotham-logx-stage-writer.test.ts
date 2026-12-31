import { expect, test } from "bun:test";
import { stageWriter } from "../../web/gotham/logx-stage-writer";

const deferred = () => {
	let resolve = () => {};
	const promise = new Promise<void>((done) => { resolve = done; });
	return { promise, resolve };
};

test("rapid stage changes create one board then preserve both orders", async () => {
	const gate = deferred();
	const writes: string[] = [];
	const snapshots: unknown[] = [];
	const writer = stageWriter(
		async (stages) => {
			writes.push("create");
			await gate.promise;
			return { id: "board", stages };
		},
		async (id, stages) => {
			writes.push(`update:${id}`);
			snapshots.push(stages);
			return { id, stages };
		},
		() => {},
		() => { throw new Error("unexpected failure"); },
	);
	const first = writer.change("10", { stage: "Packed" });
	const second = writer.change("11", { stage: "In transit" });
	const third = writer.change("10", { stage: "Delivered", deliveredAt: "2026-01-02" });
	expect(writer.stages()["10"].stage).toBe("Delivered");
	gate.resolve();
	await Promise.all([first, second, third]);
	expect(writes).toEqual(["create", "update:board", "update:board"]);
	expect(snapshots.at(-1)).toEqual({ "10": { stage: "Delivered", deliveredAt: "2026-01-02" }, "11": { stage: "In transit" } });
});

test("opening another board ignores old response and skips stale queued saves", async () => {
	const gate = deferred();
	const started = deferred();
	const visible: string[] = [];
	const writes: string[] = [];
	const writer = stageWriter(
		async (stages) => ({ id: "new", stages }),
		async (id, stages) => {
			writes.push(id);
			if (id === "a") { started.resolve(); await gate.promise; }
			return { id, stages };
		},
		(board) => visible.push(board.id),
		() => {},
	);
	writer.open({ id: "a", stages: {} });
	const old = writer.change("1", { stage: "Packed" });
	await started.promise;
	const stale = writer.change("3", { stage: "Packed" });
	writer.open({ id: "b", stages: {} });
	const next = writer.change("2", { stage: "Delivered" });
	gate.resolve();
	await Promise.all([old, stale, next]);
	expect(writes).toEqual(["a", "b"]);
	expect(visible).toEqual(["b"]);
	expect(writer.stages()).toEqual({ "2": { stage: "Delivered" } });
});

test("a stalled old board request does not block writes to the newly opened board", async () => {
	const gate = deferred();
	const writes: string[] = [];
	const visible: string[] = [];
	const writer = stageWriter(
		async (stages) => ({ id: "new", stages }),
		async (id, stages) => {
			writes.push(id);
			if (id === "a") await gate.promise;
			return { id, stages };
		},
		(board) => visible.push(board.id),
		() => {},
	);
	writer.open({ id: "a", stages: {} });
	const old = writer.change("1", { stage: "Packed" });
	writer.open({ id: "b", stages: {} });
	const next = writer.change("2", { stage: "Delivered" });
	try {
		expect(writes).toEqual(["a", "b"]);
		await next;
		expect(visible).toEqual(["b"]);
	} finally {
		gate.resolve();
		await Promise.all([old, next]);
	}
	expect(visible).toEqual(["b"]);
});

test("a late failure from the previous board cannot replace the new board status", async () => {
	const gate = deferred();
	const visible: string[] = [];
	let errors = 0;
	const writer = stageWriter(
		async (stages) => ({ id: "new", stages }),
		async (id, stages) => {
			if (id === "a") {
				await gate.promise;
				throw new Error("old request failed");
			}
			return { id, stages };
		},
		(board) => visible.push(board.id),
		() => { errors++; },
	);
	writer.open({ id: "a", stages: {} });
	const old = writer.change("1", { stage: "Packed" });
	writer.open({ id: "b", stages: {} });
	await writer.change("2", { stage: "Delivered" });
	gate.resolve();
	await old;
	expect(errors).toBe(0);
	expect(visible).toEqual(["b"]);
});

test("reopening a board waits for its earlier write without blocking other boards", async () => {
	const gate = deferred();
	const writes: string[] = [];
	const stored: Record<string, string> = {};
	const writer = stageWriter(
		async (stages) => ({ id: "new", stages }),
		async (id, stages) => {
			const stage = stages["1"].stage;
			writes.push(`${id}:${stage}`);
			if (stage === "Packed") await gate.promise;
			stored[id] = stage;
			return { id, stages };
		},
		() => {},
		() => {},
	);
	writer.open({ id: "a", stages: {} });
	const old = writer.change("1", { stage: "Packed" });
	writer.open({ id: "b", stages: {} });
	await writer.change("1", { stage: "In transit" });
	writer.open({ id: "a", stages: {} });
	const latest = writer.change("1", { stage: "Delivered" });
	try {
		expect(writes).toEqual(["a:Packed", "b:In transit"]);
	} finally {
		gate.resolve();
		await Promise.all([old, latest]);
	}
	expect(stored).toEqual({ a: "Delivered", b: "In transit" });
});

test("a later click cannot overtake a change queued during initial create", async () => {
	const createGate = deferred();
	const created = deferred();
	const writes: string[] = [];
	const writer = stageWriter(
		async (stages) => {
			await createGate.promise;
			return { id: "a", stages };
		},
		async (id, stages) => {
			writes.push(stages["1"].stage);
			return { id, stages };
		},
		() => {},
		() => {},
		() => {},
	);
	const first = writer.change("1", { stage: "Packed" });
	const second = writer.change("1", { stage: "In transit" });
	first.then(() => { writer.change("1", { stage: "Delivered" }); created.resolve(); });
	createGate.resolve();
	await created.promise;
	await second;
	await Promise.resolve();
	expect(writes).toEqual(["In transit", "Delivered"]);
});

test("a later edit cannot jump ahead of the initial create backlog", async () => {
	const createGate = deferred();
	const updateGate = deferred();
	const updateStarted = deferred();
	const writes: string[] = [];
	const writer = stageWriter(
		async (stages) => {
			await createGate.promise;
			return { id: "a", stages };
		},
		async (id, stages) => {
			const stage = stages["1"].stage;
			writes.push(stage);
			if (stage === "In transit") {
				updateStarted.resolve();
				await updateGate.promise;
			}
			return { id, stages };
		},
		() => {},
		() => {},
	);
	const first = writer.change("1", { stage: "Packed" });
	const second = writer.change("1", { stage: "In transit" });
	const third = writer.change("1", { stage: "Delivered" });
	createGate.resolve();
	await updateStarted.promise;
	const latest = writer.change("1", { stage: "Ordered" });
	updateGate.resolve();
	await Promise.all([first, second, third, latest]);
	expect(writes).toEqual(["In transit", "Delivered", "Ordered"]);
});

test("a blocked board cannot delay a newly selected different board", async () => {
	const gate = deferred();
	const writes: string[] = [];
	const writer = stageWriter(
		async (stages) => ({ id: "new", stages }),
		async (id, stages) => {
			writes.push(id);
			if (id === "a") await gate.promise;
			return { id, stages };
		},
		() => {},
		() => {},
	);
	writer.open({ id: "a", stages: {} });
	const old = writer.change("1", { stage: "Packed" });
	writer.open({ id: "a", stages: {} });
	const skipped = writer.change("2", { stage: "Packed" });
	writer.open({ id: "b", stages: {} });
	const next = writer.change("3", { stage: "Delivered" });
	await next;
	expect(writes).toEqual(["a", "b"]);
	gate.resolve();
	await Promise.all([old, skipped]);
	expect(writes).toEqual(["a", "b"]);
});

test("an earlier completion never reports later queued changes as saved", async () => {
	const firstGate = deferred();
	const secondGate = deferred();
	const statuses: string[] = [];
	const writer = stageWriter(
		async (stages) => {
			await firstGate.promise;
			return { id: "a", stages };
		},
		async (id, stages) => {
			await secondGate.promise;
			return { id, stages };
		},
		(board) => statuses.push(board.stages?.["1"]?.stage ?? ""),
		() => statuses.push("error"),
		() => statuses.push("Saving"),
	);
	const first = writer.change("1", { stage: "Packed" });
	const second = writer.change("1", { stage: "Delivered" });
	expect(statuses).toEqual(["Saving", "Saving"]);
	firstGate.resolve();
	await first;
	expect(statuses).toEqual(["Saving", "Saving"]);
	secondGate.resolve();
	await second;
	expect(statuses).toEqual(["Saving", "Saving", "Delivered"]);
});

test("failed saves retain changes for a successful retry", async () => {
	let failed = 0;
	let attempts = 0;
	const writer = stageWriter(
		async (stages) => {
			if (++attempts === 1) throw new Error("offline");
			return { id: "board", stages };
		},
		async (id, stages) => ({ id, stages }),
		() => {},
		() => { failed++; },
	);
	await writer.change("1", { stage: "Packed" });
	await writer.save();
	expect(failed).toBe(1);
	expect(attempts).toBe(2);
	expect(writer.stages()).toEqual({ "1": { stage: "Packed" } });
});
