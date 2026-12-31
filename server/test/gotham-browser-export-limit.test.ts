import { expect, test } from "bun:test";
import { currentExport, exportDocuments } from "../../web/gotham/browser-export";

test("a completed export belongs only to the search that started it", () => {
	let search = 4;
	const started = search;
	expect(currentExport(started, search)).toBe(true);
	search++;
	expect(currentExport(started, search)).toBe(false);
});

test("export includes the first 10,000 visible documents and only their export fields", () => {
	const documents = Array.from({ length: 10_001 }, (_, index) => ({ title: `Review ${index}`, body: `Text ${index}`, source: `Person/${index}` }));
	const exported = exportDocuments(documents);
	expect(exported.length).toBe(10_000);
	expect(exported[0]).toEqual({ title: "Review 0", body: "Text 0" });
	expect(exported.at(-1)).toEqual({ title: "Review 9999", body: "Text 9999" });
	expect(exported.some((document) => "source" in document)).toBe(false);
	expect(exportDocuments(documents.slice(0, 2))).toEqual([{ title: "Review 0", body: "Text 0" }, { title: "Review 1", body: "Text 1" }]);
});
