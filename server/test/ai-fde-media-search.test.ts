import { expect, test } from "bun:test";
import service from "../services/ai-fde-media-search";
import { mediaItems } from "../services/mio";

const base = "/ai-fde/api/media/v0/documents";
const call = async (suffix: string, body: unknown) => {
	const url = new URL(
		(suffix.startsWith("/media/") ? "/ai-fde/api" : base) + suffix,
		"http://localhost",
	);
	const response = await service.handle({
		path: url.pathname,
		method: "POST",
		url,
		req: new Request(url, { method: "POST" }),
		body: async () => body,
	});
	if (!response) throw new Error(suffix);
	expect(response.status).toBe(200);
	return response.json();
};

test("document semantic search ranks real media bytes and filters media item rids", async () => {
	const searchTypesPath = "/media/v0/documents/get-search-types";
	const embeddingModelsPath =
		"/media/v0/documents/get-used-embedding-models";
	const set = `ri.mio.main.media-set.${crypto.randomUUID()}`;
	const first = `ri.mio.main.media-item.${crypto.randomUUID()}`;
	const second = `ri.mio.main.media-item.${crypto.randomUUID()}`;
	const item = (rid: string, text: string) => ({
		mediaItemRid: rid,
		path: `${rid}.txt`,
		mimeType: "text/plain",
		createdAt: new Date().toISOString(),
		createdBy: "admin",
		bytes: new TextEncoder().encode(text).buffer,
	});
	mediaItems.set(
		set,
		new Map([
			[first, item(first, "The telescope observes stars and galaxies")],
			[second, item(second, "Bananas and peaches grow in the orchard")],
		]),
	);
	try {
		const types = await call(searchTypesPath, { mediaSetRids: [set] });
		expect(types.searchTypes).toEqual(["text/plain"]);
		const jsonItem = item(`ri.mio.main.media-item.${crypto.randomUUID()}`, '{"subject":"stars"}');
		jsonItem.mimeType = "application/json";
		const imageItem = item(`ri.mio.main.media-item.${crypto.randomUUID()}`, "image");
		imageItem.mimeType = "image/png";
		const collection = mediaItems.get(set);
		if (!collection) throw new Error("Missing media collection");
		collection.set(jsonItem.mediaItemRid, jsonItem);
		collection.set(imageItem.mediaItemRid, imageItem);
		expect(await call(searchTypesPath, { mediaSetRids: [set] })).toEqual({
			searchTypes: ["application/json", "text/plain"],
		});
		expect(await call(searchTypesPath, { mediaItemRids: [jsonItem.mediaItemRid] })).toEqual({
			searchTypes: ["application/json"],
		});
		expect(await call(embeddingModelsPath, { mediaItemRids: [imageItem.mediaItemRid] })).toEqual({
			embeddingModels: [],
		});
		expect(
			(await call(embeddingModelsPath, { mediaItemRids: [first] }))
				.embeddingModels,
		).toContain("local-hashing-384");
		const search = await call("/semantic-search", {
			query: "telescope stars",
			mediaItemRids: [first, second],
			limit: 1,
		});
		expect(search.results).toHaveLength(1);
		expect(search.results[0].matchedChunk.mediaItemRid).toBe(first);
		expect(search.results[0].matchedChunk.content).toContain("telescope");
		expect(
			(
				await call("/semantic-search", {
					query: "orchard",
					mediaItemRids: [second],
				})
			).results[0].matchedChunk.mediaItemRid,
		).toBe(second);
		expect(
			(await call(searchTypesPath, { mediaItemRids: ["missing"] })).searchTypes,
		).toEqual([]);
		expect(
			(await call(embeddingModelsPath, { mediaItemRids: ["missing"] }))
				.embeddingModels,
		).toEqual([]);
	} finally {
		mediaItems.delete(set);
	}
});
