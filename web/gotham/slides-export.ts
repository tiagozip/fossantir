export type ExportableDeck = { title: string } & Record<string, unknown>;

export const deckExportFilename = (title: string) => {
	const safe = title.trim().replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ");
	return `${safe || "deck"}.json`;
};

export const deckExportJson = (deck: ExportableDeck) => JSON.stringify(deck, null, 2);
