import { expect, test } from "bun:test";
import { normalizeLabel, normalizeStatus, normalizeStoredImages, reviewIsOpening, reviewWriter, type StoredImages } from "../../web/gotham/maverick-review";

type SavedReview = { id: string; updatedAt: string; images?: StoredImages };

test("reviewWriter creates one review on rapid changes and preserves all box edits", async () => {
	let creates = 0;
	const updates: { id: string; images: StoredImages }[] = [];
	const savedStates: StoredImages[] = [];
	let pendingCalls = 0;
	let releaseCreate = () => {};
	const createGate = new Promise<void>((resolve) => {
		releaseCreate = resolve;
	});

	const writer = reviewWriter<SavedReview>(
		async (images) => {
			creates++;
			await createGate;
			return { id: "review-1", updatedAt: "2026-11-30T10:00:00.000Z", images };
		},
		async (id, images) => {
			updates.push({ id, images });
			return { id, updatedAt: "2026-11-30T10:00:01.000Z", images };
		},
		(_review, latest) => savedStates.push(latest),
		() => {},
		() => pendingCalls++,
	);

	const p1 = writer.change("airports/1", [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);
	const p2 = writer.change("airports/1", [
		{ id: "airports/1#0", label: "Aircraft", status: "accepted" },
		{ id: "airports/1#1", label: "Building", status: "rejected" },
	]);
	const p3 = writer.change("stores/2", [{ id: "stores/2#0", label: "Vehicle", status: "accepted" }]);

	expect(pendingCalls).toBe(3);
	releaseCreate();
	await Promise.all([p1, p2, p3]);

	expect(creates).toBe(1);
	expect(updates.length).toBe(2);
	expect(updates.at(-1)?.images).toEqual({
		"airports/1": [
			{ id: "airports/1#0", label: "Aircraft", status: "accepted" },
			{ id: "airports/1#1", label: "Building", status: "rejected" },
		],
		"stores/2": [{ id: "stores/2#0", label: "Vehicle", status: "accepted" }],
	});
	expect(savedStates.length).toBe(1);
	expect(savedStates[0]).toEqual(writer.images());
});

test("reviewWriter retains draft images after a failed create and succeeds on retry", async () => {
	let fail = true;
	let errors = 0;
	let savedCount = 0;

	const writer = reviewWriter<SavedReview>(
		async (images) => {
			if (fail) {
				fail = false;
				throw new Error("offline");
			}
			return { id: "review-retry", updatedAt: "2026-11-30T10:00:00.000Z", images };
		},
		async (id, images) => ({ id, updatedAt: "2026-11-30T10:00:01.000Z", images }),
		() => savedCount++,
		() => errors++,
	);

	await writer.change("airports/1", [{ id: "airports/1#0", label: "Vessel", status: "accepted" }]);
	expect(errors).toBe(1);
	expect(savedCount).toBe(0);
	expect(writer.images()).toEqual({ "airports/1": [{ id: "airports/1#0", label: "Vessel", status: "accepted" }] });

	await writer.save();
	expect(savedCount).toBe(1);
});

test("reviewWriter isolates generations when opening another review while a save is in flight", async () => {
	let releaseOld = () => {};
	const oldGate = new Promise<void>((resolve) => {
		releaseOld = resolve;
	});
	const savedIds: string[] = [];

	const writer = reviewWriter<SavedReview>(
		async (images) => ({ id: "created", updatedAt: "2026-11-30T10:00:00.000Z", images }),
		async (id, images) => {
			if (id === "review-a") await oldGate;
			return { id, updatedAt: "2026-11-30T10:00:01.000Z", images };
		},
		(review) => savedIds.push(review.id),
		() => {},
	);

	writer.open({ id: "review-a", updatedAt: "2026-11-30T09:59:00.000Z", images: {} });
	const pendingOld = writer.change("airports/1", [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);

	writer.open({
		id: "review-b",
		updatedAt: "2026-11-30T09:59:30.000Z",
		images: { "stores/1": [{ id: "stores/1#0", label: "Building", status: "rejected" }] },
	});
	await writer.change("stores/1", [{ id: "stores/1#0", label: "Vehicle", status: "accepted" }]);
	releaseOld();
	await pendingOld;

	expect(savedIds).toEqual(["review-b"]);
	expect(writer.images()).toEqual({ "stores/1": [{ id: "stores/1#0", label: "Vehicle", status: "accepted" }] });
});

test("reviewWriter finishes queued writes for the old review after another review opens", async () => {
	const gate = Promise.withResolvers<void>();
	const writes: { id: string; images: StoredImages }[] = [];
	const saved: string[] = [];
	const writer = reviewWriter<SavedReview>(
		async (images) => ({ id: "created", updatedAt: "2026-11-30T10:00:00.000Z", images }),
		async (id, images) => {
			writes.push({ id, images });
			if (id === "review-a" && writes.length === 1) await gate.promise;
			return { id, updatedAt: "2026-11-30T10:00:01.000Z", images };
		},
		(review) => saved.push(review.id),
		() => {},
	);
	writer.open({ id: "review-a", updatedAt: "2026-11-30T10:00:00.000Z", images: {} });
	const first = writer.change("airports/1", [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);
	const second = writer.change("airports/1", [
		{ id: "airports/1#0", label: "Aircraft", status: "accepted" },
		{ id: "airports/1#1", label: "Vehicle", status: "rejected" },
	]);
	writer.open({ id: "review-b", updatedAt: "2026-11-30T10:00:00.000Z", images: {} });
	gate.resolve();
	await Promise.all([first, second]);
	expect(writes.map((write) => write.id)).toEqual(["review-a", "review-a"]);
	expect(writes[1].images["airports/1"]).toHaveLength(2);
	expect(saved).toEqual([]);
	expect(writer.id()).toBe("review-b");
});

test("reviewWriter preserves queued edits when opening another review during the first create", async () => {
	const gate = Promise.withResolvers<void>();
	const writes: { id: string; images: StoredImages }[] = [];
	const saved: string[] = [];
	const writer = reviewWriter<SavedReview>(
		async (images) => {
			await gate.promise;
			return { id: "created", updatedAt: "2026-11-30T10:00:00.000Z", images };
		},
		async (id, images) => {
			writes.push({ id, images });
			return { id, updatedAt: "2026-11-30T10:00:01.000Z", images };
		},
		(review) => saved.push(review.id),
		() => {},
	);
	const first = writer.change("airports/1", [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);
	const second = writer.change("airports/1", [
		{ id: "airports/1#0", label: "Aircraft", status: "accepted" },
		{ id: "airports/1#1", label: "Vehicle", status: "rejected" },
	]);
	writer.open({ id: "review-b", updatedAt: "2026-11-30T10:00:00.000Z", images: {} });
	gate.resolve();
	await Promise.all([first, second]);
	expect(writes.map((write) => write.id)).toEqual(["created"]);
	expect(writes[0].images["airports/1"]).toHaveLength(2);
	expect(saved).toEqual([]);
	expect(writer.id()).toBe("review-b");
});

test("reopening a review while its writes are pending keeps its latest draft instead of a stale server snapshot", async () => {
	const gate = Promise.withResolvers<void>();
	const writer = reviewWriter<SavedReview>(
		async (images) => ({ id: "created", updatedAt: "2026-11-30T10:00:00.000Z", images }),
		async (id, images) => {
			await gate.promise;
			return { id, updatedAt: "2026-11-30T10:00:01.000Z", images };
		},
		() => {},
		() => {},
	);
	const old = { id: "review-a", updatedAt: "2026-11-30T10:00:00.000Z", images: {} };
	writer.open(old);
	const saving = writer.change("airports/1", [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);
	writer.open({ id: "review-b", updatedAt: old.updatedAt, images: {} });
	const reopened = writer.open(old);
	expect(reopened["airports/1"]).toEqual([{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);
	gate.resolve();
	await saving;
	expect(writer.images()["airports/1"]).toEqual(reopened["airports/1"]);
});

test("reopening after a save completes ignores an older linked-review response", async () => {
	const gate = Promise.withResolvers<void>();
	let persisted: StoredImages = {};
	const writer = reviewWriter<SavedReview>(
		async (images) => ({ id: "created", updatedAt: "2026-11-30T10:00:00.000Z", images }),
		async (id, images) => {
			await gate.promise;
			persisted = images;
			return { id, updatedAt: "2026-11-30T10:00:01.000Z", images };
		},
		() => {},
		() => {},
	);
	const stale = { id: "review-a", updatedAt: "2026-11-30T10:00:00.000Z", images: {} };
	writer.open(stale);
	const saving = writer.change("airports/1", [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);
	writer.open({ id: "review-b", updatedAt: stale.updatedAt, images: {} });
	gate.resolve();
	await saving;
	const reopened = writer.open(stale);
	expect(reopened).toEqual(persisted);
	writer.open({ id: "review-b", updatedAt: stale.updatedAt, images: {} });
	expect(writer.open(stale)).toEqual(persisted);
	await writer.change("airports/2", [{ id: "airports/2#0", label: "Vehicle", status: "accepted" }]);
	expect(persisted["airports/1"]?.[0].status).toBe("accepted");
	expect(persisted["airports/2"]?.[0].status).toBe("accepted");
});

test("an equal-revision linked response cannot discard a locally saved draft", async () => {
	const writer = reviewWriter<SavedReview>(
		async (images) => ({ id: "created", updatedAt: "2026-11-30T10:00:00.000Z", images }),
		async (id, images) => ({ id, updatedAt: "2026-11-30T10:00:00.000Z", images }),
		() => {},
		() => {},
	);
	const old = { id: "review-a", updatedAt: "2026-11-30T10:00:00.000Z", images: {} };
	writer.open(old);
	await writer.change("airports/1", [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);
	writer.open({ id: "review-b", updatedAt: old.updatedAt, images: {} });
	const reopened = writer.open(old);
	expect(reopened["airports/1"]?.[0].status).toBe("accepted");
});

test("reopening a review after a failed update retains its retryable draft", async () => {
	let offline = true;
	let persisted: StoredImages = {};
	const writer = reviewWriter<SavedReview>(
		async (images) => ({ id: "created", updatedAt: "2026-11-30T10:00:00.000Z", images }),
		async (id, images) => {
			if (offline) throw new Error("offline");
			persisted = images;
			return { id, updatedAt: "2026-11-30T10:00:01.000Z", images };
		},
		() => {},
		() => {},
	);
	const old = { id: "review-a", updatedAt: "2026-11-30T10:00:00.000Z", images: {} };
	writer.open(old);
	await writer.change("airports/1", [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);
	writer.open({ id: "review-b", updatedAt: old.updatedAt, images: {} });
	const reopened = writer.open(old);
	expect(reopened["airports/1"]).toEqual([{ id: "airports/1#0", label: "Aircraft", status: "accepted" }]);
	expect(writer.status()).toBe("failed");
	offline = false;
	await writer.save();
	expect(writer.status()).toBe("saved");
	expect(persisted).toEqual(reopened);
	writer.open({ ...old, updatedAt: "2026-11-30T10:00:02.000Z", images: {} });
	expect(writer.images()).toEqual({});
});

test("normalize helpers and reviewIsOpening guard malformed values and pending URLs", () => {
	expect(normalizeLabel("Vessel", "Vehicle")).toBe("Vessel");
	expect(normalizeLabel("UnknownLabel", "Building")).toBe("Building");
	expect(normalizeStatus("accepted")).toBe("accepted");
	expect(normalizeStatus("rejected")).toBe("rejected");
	expect(normalizeStatus("invalid")).toBe("pending");
	expect(
		normalizeStoredImages({
			"airports/1": [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }, { bad: true }],
			notArray: "skip",
		}),
	).toEqual({
		"airports/1": [{ id: "airports/1#0", label: "Aircraft", status: "accepted" }],
	});
	expect(reviewIsOpening("?review=ri.gotham-artifact.0-0.maverick-review.1", undefined)).toBe(true);
	expect(reviewIsOpening("?review=ri.gotham-artifact.0-0.maverick-review.1", "ri.gotham-artifact.0-0.maverick-review.1")).toBe(false);
	expect(reviewIsOpening("", undefined)).toBe(false);
});
