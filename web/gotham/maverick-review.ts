export const maverickLabels = ["Vehicle", "Building", "Vessel", "Aircraft"] as const;
export type MaverickLabel = (typeof maverickLabels)[number];
export type MaverickStatus = "pending" | "accepted" | "rejected";
export type StoredBox = { id: string; label: string; status: MaverickStatus };
export type StoredImages = Record<string, StoredBox[]>;

type Review = { id: string; title?: unknown; images?: unknown; updatedAt?: string };

const validLabels = new Set<string>(maverickLabels);
const validStatuses = new Set<string>(["pending", "accepted", "rejected"]);

export const normalizeLabel = (value: unknown, fallback: string): string =>
	typeof value === "string" && validLabels.has(value) ? value : fallback;

export const normalizeStatus = (value: unknown): MaverickStatus =>
	typeof value === "string" && validStatuses.has(value) ? (value as MaverickStatus) : "pending";

export const normalizeStoredImages = (raw: unknown): StoredImages => {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const out: StoredImages = {};
	for (const [imageId, entries] of Object.entries(raw as Record<string, unknown>)) {
		if (!Array.isArray(entries)) continue;
		out[imageId] = entries.flatMap((entry): StoredBox[] => {
			if (!entry || typeof entry !== "object") return [];
			const item = entry as Record<string, unknown>;
			if (typeof item.id !== "string") return [];
			return [{
				id: item.id,
				label: typeof item.label === "string" ? item.label : "",
				status: normalizeStatus(item.status),
			}];
		});
	}
	return out;
};

export const reviewIsOpening = (search: string, currentId?: string) => {
	const wanted = new URLSearchParams(search).get("review");
	return !!wanted && wanted !== currentId;
};

export const reviewWriter = <T extends Review>(
	create: (images: StoredImages) => Promise<T>,
	update: (id: string, images: StoredImages) => Promise<T>,
	onSaved: (review: T, images: StoredImages) => void,
	onError: () => void,
	onPending: () => void = () => {},
) => {
	type Draft = { review?: T; images: StoredImages; pending?: Promise<void>; sequence: number; failed?: boolean };
	let draft: Draft = { images: {}, sequence: 0 };
	const drafts = new Map<string, Draft>();
	const entries = new Map<string, Draft>();
	const tails = new Map<string, Promise<void>>();
	const queue = (key: string, run: () => Promise<void>) => {
		const previous = tails.get(key);
		const result = previous ? previous.then(run) : run();
		tails.set(key, result);
		void result.finally(() => {
			if (tails.get(key) === result) tails.delete(key);
		});
		return result;
	};
	return {
		open(next?: T) {
			if (!next) {
				draft = { images: {}, sequence: 0 };
				return draft.images;
			}
			const existing = drafts.get(next.id);
			const incomingTime = Date.parse(next.updatedAt ?? "");
			const localTime = Date.parse(existing?.review?.updatedAt ?? "");
			const stale = existing && existing.sequence > 0 && Number.isFinite(incomingTime) && Number.isFinite(localTime) && incomingTime <= localTime;
			if (existing && (existing.pending || existing.failed || stale)) {
				existing.review = { ...next, updatedAt: stale ? existing.review?.updatedAt : next.updatedAt, images: existing.images };
				draft = existing;
				return draft.images;
			}
			draft = { review: next, images: normalizeStoredImages(next.images), sequence: 0 };
			drafts.set(next.id, draft);
			return draft.images;
		},
		resume(entry?: string) {
			draft = (entry ? entries.get(entry) : undefined) ?? { images: {}, sequence: 0 };
			return draft.review;
		},
		remember(entry: string) {
			entries.set(entry, draft);
		},
		forget(entry: string) {
			entries.delete(entry);
		},
		images: () => draft.images,
		id: () => draft.review?.id,
		status: () => draft.pending ? "saving" : draft.failed ? "failed" : "saved",
		change(imageId: string, boxes: StoredBox[]) {
			draft.images = { ...draft.images, [imageId]: boxes };
			return this.save();
		},
		save() {
			const current = draft;
			const snapshot = current.images;
			const writeSequence = ++current.sequence;
			const isLatest = () => draft === current && writeSequence === current.sequence;
			onPending();
			const write = async (target?: string) => {
				try {
					const saved = target ? await update(target, snapshot) : await create(snapshot);
					current.review = saved;
					drafts.set(saved.id, current);
					if (writeSequence === current.sequence) current.failed = false;
					if (isLatest()) onSaved({ ...saved, images: current.images }, current.images);
				} catch {
					if (writeSequence === current.sequence) current.failed = true;
					if (isLatest()) onError();
				}
			};
			const run = async () => {
				const target = current.review?.id;
				await (target ? queue(target, () => write(target)) : write());
			};
			const result = current.pending ? current.pending.then(run) : run();
			current.pending = result;
			void result.finally(() => {
				if (current.pending === result) current.pending = undefined;
			});
			return result;
		},
	};
};
