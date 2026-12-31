import { kvGet, kvSet, migrate } from "../db";
import seed from "../captured/documentation/api/v2/release-notes/pagination.body" with { type: "json" };

export type ReleaseNote = (typeof seed.releaseNotes)[number];

export const releaseNotes = async () => {
	const stored = await kvGet<ReleaseNote[]>("release-notes", "notes");
	if (stored) return stored;
	await kvSet("release-notes", "notes", seed.releaseNotes);
	return seed.releaseNotes;
};

export const saveReleaseNotes = async (notes: ReleaseNote[]) => {
	await migrate();
	await kvSet("release-notes", "notes", notes);
};

export const saveReleaseNoteMedia = async (filename: string, bytes: Uint8Array) => {
	await migrate();
	await kvSet("release-note-media", filename, Buffer.from(bytes).toString("base64"));
};

export const releaseNoteMedia = async (filename: string) => {
	const encoded = await kvGet<string>("release-note-media", filename);
	return encoded === undefined ? undefined : Buffer.from(encoded, "base64");
};

export const queryReleaseNotes = async (input: Record<string, unknown>) => {
	const apps = Array.isArray(input.supportedApplicationIds) ? input.supportedApplicationIds : [];
	const notes = (await releaseNotes()).filter((note) => {
		if (input.productId && note.productId !== input.productId) return false;
		if (input.startDate && note.date < String(input.startDate)) return false;
		if (input.endDate && note.date > String(input.endDate)) return false;
		if (input.date && !note.date.startsWith(String(input.date).slice(0, 10))) return false;
		if (apps.length && !note.applications.some((app) => apps.includes(app.applicationId) || apps.includes(app.frontendApplicationId))) return false;
		return true;
	}).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
	const offset = Math.max(0, Math.trunc(Number(input.offset) || 0));
	const pageSize = Math.min(500, Math.max(1, Math.trunc(Number(input.pageSize) || 30)));
	return { releaseNotes: notes.slice(offset, offset + pageSize), nextOffset: offset + pageSize < notes.length ? offset + pageSize : null };
};
