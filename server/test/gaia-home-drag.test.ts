import { describe, expect, test } from "bun:test";
import { droppedObjectRef } from "../../web/gotham/slides-drop";
import { homeArtifactDrag, objectLinkDrag } from "../../web/gotham/gaia-home-drag";

describe("Gaia Home artifact drag", () => {
	test("transfers a same-origin deck link without labels or credentials", () => {
		const entries = new Map<string, string>();
		const transfer = { effectAllowed: "uninitialized", setData: (type: string, value: string) => entries.set(type, value) } as DataTransfer;
		homeArtifactDrag(transfer, "/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.123", "http://localhost:8903");
		expect(transfer.effectAllowed).toBe("copy");
		expect([...entries]).toEqual([["text/uri-list", "http://localhost:8903/workspace/slidesHomeApp?deck=ri.gotham-artifact.0-0.deck.123"]]);
	});
	test("does not transfer an off-origin link", () => {
		const entries: string[] = [];
		const transfer = { effectAllowed: "uninitialized", setData: (_: string, value: string) => entries.push(value) } as DataTransfer;
		homeArtifactDrag(transfer, "https://outside.invalid/collection", "http://localhost:8903");
		homeArtifactDrag(transfer, "http://someone:secret@localhost:8903/workspace/slidesHomeApp?deck=one", "http://localhost:8903");
		expect(entries).toEqual([]);
	});
	test("object rows publish a link that the drop targets read back", () => {
		const entries = new Map<string, string>();
		const transfer = { effectAllowed: "uninitialized", setData: (type: string, value: string) => entries.set(type, value) } as DataTransfer;
		objectLinkDrag(transfer, "airports", "AMS/1", "Amsterdam", "http://localhost:8903");
		expect(transfer.effectAllowed).toBe("copyLink");
		expect(entries.get("text/plain")).toBe("Amsterdam");
		expect(droppedObjectRef(entries.get("text/uri-list") ?? "", "http://localhost:8903")).toEqual({ type: "airports", pk: "AMS/1" });
	});
});
