import { expect, spyOn, test } from "bun:test";
import { explorerLoaders } from "../../web/gotham/explorer-loaders";
import { runPath } from "../../web/gotham/explorer-path";

test("a filter and foreign-key pivot can find source and target objects after the first page", async () => {
	const request = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const url = new URL(String(input), "http://localhost");
		if (url.pathname.endsWith("/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "related", objectTypeApiName: "pagedTarget", foreignKeyPropertyApiName: "ref" }] });
		const type = url.pathname.split("/").at(-1);
		const next = url.searchParams.get("pageToken");
		const data = Array.from({ length: next ? 1 : 1000 }, (_, i) => ({ __apiName: type, __primaryKey: String(next ? 1000 : i), name: next ? "Last" : "Earlier", ref: String(next ? 1000 : i) }));
		return Response.json({ data, nextPageToken: next ? undefined : "offset+/=" });
	});
	try {
		const result = await runPath("pagedSource", [{ kind: "keyword", text: "last" }, { kind: "link", label: "Related", link: "related", to: "pagedTarget" }], explorerLoaders);
		expect(result.counts).toEqual([[1001, 1], [1, 1]]);
		expect(result.objs.map((object) => [object.__apiName, object.__primaryKey])).toEqual([["pagedTarget", "1000"]]);
	} finally {
		request.mockRestore();
	}
});

test("a pivot follows linked object cursors without changing the source key", async () => {
	const tokens: (string | null)[] = [];
	const request = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const url = new URL(String(input), "http://localhost");
		expect(url.pathname).toEndWith("/objects/source/a%2Fb/links/related");
		const token = url.searchParams.get("pageToken");
		tokens.push(token);
		const data = Array.from({ length: token ? 1 : 200 }, (_, i) => ({ __apiName: "target", __primaryKey: String(token ? 200 : i) }));
		return Response.json({ data, nextPageToken: token ? null : "cursor+/=" });
	});
	try {
		const values = await explorerLoaders.linked("source", "a/b", "related");
		expect(tokens).toEqual([null, "cursor+/="]);
		expect(values.map((o) => o.__primaryKey)).toEqual(Array.from({ length: 201 }, (_, i) => String(i)));
	} finally {
		request.mockRestore();
	}
});

test("a repeated cursor fails the pivot instead of looping or returning partial results", async () => {
	const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ data: [], nextPageToken: "again" })).mockResolvedValueOnce(Response.json({ data: [], nextPageToken: "again" }));
	try {
		await expect(explorerLoaders.linked("source", "one", "related")).rejects.toThrow("Repeated object page token");
		expect(request).toHaveBeenCalledTimes(2);
	} finally {
		request.mockRestore();
	}
});
