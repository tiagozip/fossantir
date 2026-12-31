import { type Saved, saved } from "./api";
import { reviewWriter, type StoredImages } from "./maverick-review";

const entryKey = "gothamMaverickDraft";
export const draftEntry = (): string | undefined => history.state?.[entryKey];
export const ensureDraftEntry = () => {
	const existing = draftEntry();
	if (existing) return existing;
	const entry = Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) => value.toString(16).padStart(8, "0")).join("");
	history.replaceState({ ...history.state, [entryKey]: entry }, "");
	return entry;
};

type Listener = {
	saved: (next: Saved, images: StoredImages) => void;
	message: (message: string) => void;
};
let listener: Listener | undefined;
export const observeReview = (next: Listener) => {
	listener = next;
	return () => { if (listener === next) listener = undefined; };
};

export const writer = reviewWriter<Saved>(
	(images) => saved.create("detections", { title: "Detection review", images }),
	(id, images) => saved.update("detections", id, { images }),
	(next, images) => listener?.saved(next, images),
	() => listener?.message("Could not save"),
	() => listener?.message("Saving…"),
);
