import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TracksPanel } from "../../web/gotham/gaia-panels";

const track = { key: "test", name: "Van 7", id: "7", type: "Delivery van", source: "Deliveries", lon: 5, lat: 50, properties: [], updatedAt: "2026-11-26T12:00:00Z", stale: false };
const props = { tracks: [track], loading: false, onRetry: () => {}, onClose: () => {}, onLayers: () => {}, onCenter: () => {}, onFollow: () => {} };

test("retained tracks keep their actions while reporting a failed refresh", () => {
	const html = renderToStaticMarkup(<TracksPanel {...props} error="Source unavailable" />);
	expect(html).toContain("Van 7");
	expect(html).toContain("Track updates unavailable");
	expect(html).toContain("Source unavailable");
	expect(html).toContain("Try again");
	expect(html).toContain('aria-label="Follow on map"');
});

test("only the followed track offers to stop following", () => {
	const idle = renderToStaticMarkup(<TracksPanel {...props} />);
	expect(idle).toContain('aria-label="Follow on map"');
	expect(idle).toContain('aria-label="Assign task"');
	expect(idle).toContain('aria-label="Add to my objects"');
	expect(idle).toContain('aria-label="More actions for Van 7"');
	const following = renderToStaticMarkup(<TracksPanel {...props} followKey={track.key} />);
	expect(following).toContain('aria-label="Stop following"');
	expect(following).toContain('data-following="true"');
});
