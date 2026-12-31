import { expect, test } from "bun:test";
import { deckExportFilename, deckExportJson } from "../../web/gotham/slides-export";

test("deck export keeps slide content and related resource ids", () => {
	const deck = { title: "Harbor briefing", id: "deck-harbor", slides: [{ id: "slide-overview", kind: "text", title: "Overview", body: "Dock activity", template: { related: { maps: [{ rid: "map-harbor", type: "gaia-map", name: "Harbor overview" }] } } }] };
	expect(JSON.parse(deckExportJson(deck))).toEqual(deck);
});

test("deck download names remove path and platform reserved characters", () => {
	expect(deckExportFilename("Harbor / Supply: 2026?")).toBe("Harbor - Supply- 2026-.json");
	expect(deckExportFilename("  ")).toBe("deck.json");
	expect(deckExportFilename("Harbor briefing")).toBe("Harbor briefing.json");
});
