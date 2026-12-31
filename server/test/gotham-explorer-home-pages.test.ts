import { expect, spyOn, test } from "bun:test";
import { searchExplorerHome } from "../../web/gotham/explorer-home-search";

test("Home search finds objects after the first ontology page without losing their object type", async () => {
	const calls: (string | null)[] = [];
	const request = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const url = new URL(String(input), "http://localhost");
		if (url.pathname.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "people", displayName: "People", properties: {} }] });
		if (!url.pathname.endsWith("/objects/people")) throw new Error(`Unexpected request: ${url.pathname}`);
		const token = url.searchParams.get("pageToken");
		calls.push(token);
		return Response.json({ data: token ? [{ __apiName: "people", __primaryKey: "later", name: "Needle" }] : Array.from({ length: 1000 }, (_, i) => ({ __apiName: "people", __primaryKey: String(i), name: "Earlier" })), nextPageToken: token ? null : "cursor+/=" });
	});
	try {
		const hits = await searchExplorerHome("needle");
		expect(calls).toEqual([null, "cursor+/="]);
		expect(hits.map(({ obj, type }) => [obj.__primaryKey, type.apiName])).toEqual([["later", "people"]]);
	} finally {
		request.mockRestore();
	}
});

test("an abandoned Home search does not follow the cursor from its in-flight page", async () => {
	const started = Promise.withResolvers<void>();
	const page = Promise.withResolvers<Response>();
	const cursors: (string | null)[] = [];
	const controller = new AbortController();
	const request = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const url = new URL(String(input), "http://localhost");
		if (url.pathname.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "people", displayName: "People", properties: {} }] });
		const cursor = url.searchParams.get("pageToken");
		cursors.push(cursor);
		if (cursor) return Response.json({ data: [] });
		started.resolve();
		return page.promise;
	});
	try {
		const search = searchExplorerHome("needle", controller.signal);
		await started.promise;
		controller.abort();
		page.resolve(Response.json({ data: [], nextPageToken: "later" }));
		await expect(search).rejects.toMatchObject({ name: "AbortError" });
		expect(cursors).toEqual([null]);
	} finally {
		request.mockRestore();
	}
});
