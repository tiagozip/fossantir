import { expect, test } from "bun:test";
import { hitExcerpt } from "../../web/gotham/browser-excerpt";

test("starts a result excerpt a few words before the first keyword hit", () => {
	const body = "Officials met on Monday to review the harbour budget.\n\nLater that week customs officers seized a container of ivory at the port.";
	const excerpt = hitExcerpt(body, "IVORY");
	expect(excerpt?.startsWith("…")).toBe(true);
	expect(excerpt?.includes("\n")).toBe(false);
	expect(excerpt?.toLowerCase().indexOf("ivory")).toBeLessThanOrEqual(32);
	expect(excerpt?.endsWith("ivory at the port.")).toBe(true);
	expect(excerpt?.slice(1).split(" ")[0]).not.toBe("");
	expect(hitExcerpt("ivory first", "ivory")).toBe("ivory first");
	expect(hitExcerpt("no match here", "ivory")).toBeUndefined();
	expect(hitExcerpt("anything", "  ")).toBeUndefined();
});
