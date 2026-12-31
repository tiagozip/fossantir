import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TracksPanel } from "../../web/gotham/gaia-panels";

const track = { key: "f/1", id: "1", name: "Crew 1", type: "Field crew", source: "Crews", sourceId: "crews", props: {}, lon: 5, lat: 50, properties: [], updatedAt: "2026-11-29T20:00:00Z", stale: false };
const props = { loading: false, onRetry: () => {}, onClose: () => {}, onLayers: () => {}, onCenter: () => {}, onFollow: () => {} };
const count = (html: string) => html.match(/gx-track-panel-count">([^<]*)</)?.[1];

test("the header count is hidden until the first load settles", () => {
	expect(count(renderToStaticMarkup(<TracksPanel {...props} tracks={[]} loading />))).toBeUndefined();
	expect(count(renderToStaticMarkup(<TracksPanel {...props} tracks={[]} error="Feed unavailable" />))).toBeUndefined();
	expect(count(renderToStaticMarkup(<TracksPanel {...props} tracks={[]} />))).toBe("0");
	expect(count(renderToStaticMarkup(<TracksPanel {...props} tracks={[track]} loading />))).toBe("1");
	expect(count(renderToStaticMarkup(<TracksPanel {...props} tracks={[track]} error="Feed unavailable" />))).toBe("1");
});
