import { authorize } from "../lib/access";
import { embed, LOCAL_EMBEDDING_MODEL } from "../lib/embeddings";
import { json, type Service } from "../router";
import { mediaItems } from "./mio";

const prefix = "/ai-fde/api/media/v0/documents";
type Input = {
	query?: string;
	limit?: number;
	mediaItemRids?: string[];
	mediaSetRids?: string[];
};
const documents = (input: Input) => {
	const selected = new Set(input.mediaItemRids);
	const sets = new Set(input.mediaSetRids);
	return [...mediaItems.entries()].flatMap(([mediaSetRid, collection]) => {
		if (sets.size && !sets.has(mediaSetRid)) return [];
		return [...collection.values()]
			.filter((item) => !selected.size || selected.has(item.mediaItemRid))
			.filter(
				(item) =>
					item.mimeType.startsWith("text/") || item.mimeType.includes("json"),
			)
			.map((item) => ({
				item,
				mediaSetRid,
				content: new TextDecoder().decode(item.bytes).slice(0, 4000),
			}));
	});
};

export default {
	name: "ai-fde-media-search",
	prefix,
	handle: async ({ path, method, body }) => {
		if (method !== "POST") return undefined;
		if (
			![
				"/semantic-search",
				"/get-search-types",
				"/get-used-embedding-models",
			].includes(path.slice(prefix.length))
		)
			return undefined;
		const input = (await body()) as Input;
		const candidates = documents(input);
		const allowed = new Set<string>();
		for (const row of candidates)
			if ((await authorize(row.mediaSetRid)).allowed)
				allowed.add(row.mediaSetRid);
		const entries = candidates.filter((row) => allowed.has(row.mediaSetRid));
		if (path === `${prefix}/get-search-types`)
			return json({
				searchTypes: [
					...new Set(entries.map((row) => row.item.mimeType)),
				].sort(),
			});
		if (path === `${prefix}/get-used-embedding-models`)
			return json({
				embeddingModels: entries.length ? [LOCAL_EMBEDDING_MODEL] : [],
			});
		if (!input.query?.trim()) return json({ results: [] });
		const texts = entries.map((row) => row.content);
		const { vectors } = await embed(
			[input.query, ...texts],
			LOCAL_EMBEDDING_MODEL,
		);
		const results = entries
			.map((row, index) => ({
				matchedChunk: {
					content: row.content,
					mediaItemRid: row.item.mediaItemRid,
					mediaSetRid: row.mediaSetRid,
					page: 0,
				},
				score: vectors[0].reduce(
					(sum, value, dimension) =>
						sum + value * vectors[index + 1][dimension],
					0,
				),
			}))
			.sort((a, b) => b.score - a.score)
			.slice(0, Math.max(0, Number(input.limit) || 10));
		return json({ results });
	},
} satisfies Service;
