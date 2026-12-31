import { expect, test } from "bun:test";
import { presentationIndex, reorderSlides } from "../../web/gotham/slides-order";
import { addRelatedItem, relatedItemHref, removeRelatedItem } from "../../web/gotham/slides-template";

test("slide moves preserve every slide and keep the insert position", () => {
	const slides = ["intro", "analysis", "decision", "appendix"];
	expect(reorderSlides(slides, 0, 3)).toEqual(["analysis", "decision", "appendix", "intro"]);
	expect(reorderSlides(slides, 3, 1)).toEqual(["intro", "appendix", "analysis", "decision"]);
	expect(reorderSlides(slides, 1, 2)).toEqual(["intro", "decision", "analysis", "appendix"]);
	expect(slides).toEqual(["intro", "analysis", "decision", "appendix"]);
	expect(reorderSlides(slides, 2, 9)).toEqual(slides);
});

test("presentation navigation handles paging and boundaries", () => {
	expect(presentationIndex(0, 3, "PageDown")).toBe(1);
	expect(presentationIndex(2, 3, " ")).toBe(2);
	expect(presentationIndex(1, 3, "ArrowUp")).toBe(0);
	expect(presentationIndex(0, 3, "Backspace")).toBe(0);
	expect(presentationIndex(0, 3, "End")).toBe(2);
	expect(presentationIndex(2, 3, "Home")).toBe(0);
	expect(presentationIndex(1, 3, "x")).toBeUndefined();
	expect(presentationIndex(1, 3, " ", true)).toBeUndefined();
	expect(presentationIndex(1, 3, "Enter", true)).toBeUndefined();
	expect(presentationIndex(1, 3, "ArrowRight", true)).toBe(2);
});

test("related slide resources add without duplicates and remove by rid", () => {
	const map = { rid: "ri.gotham-artifact.0-0.gaia-map.harbor", type: "gaia-map", name: "Harbor operations" };
	const sheet = { rid: "ri.gotham-artifact.0-0.sheet.orders", type: "sheet", name: "Supply sheet" };
	const decoratedMap = { ...map, operations: ["compass:share-resource"] };
	const once = addRelatedItem(undefined, "maps", decoratedMap);
	expect(once).toEqual({ related: { maps: [map] } });
	expect(addRelatedItem(once, "maps", map)).toEqual(once);
	const withSheet = addRelatedItem(once, "sheets", sheet);
	expect(removeRelatedItem(withSheet, "maps", map.rid)).toEqual({ related: { maps: [], sheets: [sheet] } });
	expect(relatedItemHref(map)).toBe(`/workspace/gaiaHomeApp?map=${map.rid}`);
	expect(relatedItemHref(sheet)).toBe(`/workspace/sheets?sheet=${sheet.rid}`);
	expect(relatedItemHref({ rid: "ri.product.pdf", type: "pdf", name: "Brief" })).toBe("/workspace/compass/view/ri.product.pdf?foundry=1");
});
