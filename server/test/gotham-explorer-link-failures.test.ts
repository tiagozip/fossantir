import { expect, spyOn, test } from "bun:test";
import { explorerLoaders } from "../../web/gotham/explorer-loaders";
import { runPath, type Step } from "../../web/gotham/explorer-path";

test("a failed pivot retries rather than publishing a partial object set", async () => {
	const path: Step[] = [{ kind: "link", label: "Related", link: "related", to: "target" }];
	let failAt = "/objectTypes/source/outgoingLinkTypes";
	const request = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const url = new URL(String(input), "http://localhost");
		if (failAt && url.pathname.endsWith(failAt)) return new Response(null, { status: 503 });
		if (url.pathname.endsWith("/objectTypes/source/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "related", objectTypeApiName: "target" }] });
		if (url.pathname.endsWith("/objects/source")) return Response.json({ data: ["a", "b"].map((key) => ({ __apiName: "source", __primaryKey: key })) });
		if (url.pathname.endsWith("/links/related")) return Response.json({ data: [{ __apiName: "target", __primaryKey: url.pathname.split("/").at(-3) }] });
		return Response.json({ data: [] });
	});
	try {
		await expect(runPath("source", path, explorerLoaders)).rejects.toThrow("503");
		failAt = "/objects/source/b/links/related";
		await expect(runPath("source", path, explorerLoaders)).rejects.toThrow("503");
		failAt = "";
		const result = await runPath("source", path, explorerLoaders);
		expect(result.objs.map((o) => o.__primaryKey)).toEqual(["a", "b"]);
		expect(result.counts).toEqual([[2, 2]]);
	} finally {
		request.mockRestore();
	}
});
