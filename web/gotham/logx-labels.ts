const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export const mapStoreLabel = (value: unknown, limit = 24) => {
	const label = String(value);
	const characters = Array.from(graphemes.segment(label), ({ segment }) => segment);
	if (characters.length <= limit) return label;
	return `${characters.slice(0, Math.max(1, limit - 1)).join("")}…`;
};
