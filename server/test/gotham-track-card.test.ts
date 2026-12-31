import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TrackCard } from "../../web/gotham/gaia-panels";

const track = {
	name: "Harbor shuttle",
	type: "Vessel",
	properties: [{ label: "Speed", value: "12 kn" }],
};

test("renders track identity, labeled properties, update time and actions", () => {
	const html = renderToStaticMarkup(
		createElement(TrackCard, {
			...track,
			updatedAt: "2025-05-07T18:04:05Z",
			actions: createElement("button", { type: "button" }, "Follow on map"),
		}),
	);
	expect(html).toMatch(/<article[^>]+aria-labelledby="[^"]+"/);
	expect(html).toContain(">Harbor shuttle</h3>");
	expect(html).toContain(">Vessel</div>");
	expect(html).toContain("<dt>Speed</dt><dd>12 kn</dd>");
	expect(html).toContain(">Live</span>");
	expect(html).toContain('<time dateTime="2025-05-07T18:04:05.000Z">7 May 2025, 18:04:05 UTC</time>');
	expect(html).toContain('<footer class="gx-track-card-actions"><button type="button">Follow on map</button></footer>');
});

test("keeps each property label and value together in an ordered row", async () => {
	const html = renderToStaticMarkup(
		createElement(TrackCard, { ...track, properties: [...track.properties, { label: "Route", value: "Harbor loop" }] }),
	);
	expect(html).toContain('<dl class="gx-track-card-properties"><div><dt>Speed</dt><dd>12 kn</dd></div><div><dt>Route</dt><dd>Harbor loop</dd></div></dl>');
	const styles = await Bun.file(new URL("../../web/gotham/gaia-track-card.css", import.meta.url)).text();
	expect(styles).toMatch(/\.gx-track-card-properties > div\s*\{[^}]*grid-template-columns: minmax\(0, 44\.5fr\) minmax\(0, 55\.5fr\)/);
});

test("distinguishes update timestamps from different years", () => {
	const dates = ["2024-05-07T18:04:05Z", "2025-05-07T18:04:05Z"];
	const html = dates.map((updatedAt) => renderToStaticMarkup(createElement(TrackCard, { ...track, stale: true, updatedAt })));
	expect(html[0]).toContain("7 May 2024, 18:04:05 UTC");
	expect(html[1]).toContain("7 May 2025, 18:04:05 UTC");
});

test("keeps fresh and stale card wording distinct", () => {
	const fresh = renderToStaticMarkup(createElement(TrackCard, { ...track, updatedAt: "2025-05-07T18:04:05Z" }));
	const stale = renderToStaticMarkup(createElement(TrackCard, { ...track, updatedAt: "2099-05-07T18:04:05Z", stale: true }));
	expect(fresh).toContain('class="gx-track-card-status">Live');
	expect(fresh).not.toContain("gx-track-card-stale");
	expect(stale).toContain('class="gx-track-card-status gx-track-card-stale">Stale');
	expect(stale).not.toContain(">Live</span>");
	expect(stale).toContain("7 May 2099, 18:04:05 UTC");
});

test("escapes externally supplied track names, types and properties", () => {
	const html = renderToStaticMarkup(
		createElement(TrackCard, {
			name: '<img src="x" onerror="alert(1)">',
			type: "Vessel & Crew",
			properties: [{ label: "<script>", value: '"12" & <14>' }],
		}),
	);
	expect(html).not.toContain("<img");
	expect(html).not.toContain("<script>");
	expect(html).toContain("&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;</h3>");
	expect(html).toContain(">Vessel &amp; Crew</div>");
	expect(html).toContain("<dt>&lt;script&gt;</dt><dd>&quot;12&quot; &amp; &lt;14&gt;</dd>");
});

test("does not mark stale or undated observations live", () => {
	const stale = renderToStaticMarkup(createElement(TrackCard, { ...track, stale: true, updatedAt: "2025-05-07T18:04:05Z" }));
	expect(stale).toContain(">Stale</span>");
	expect(stale).toContain("<time ");
	for (const updatedAt of [undefined, "not a date"]) {
		const html = renderToStaticMarkup(createElement(TrackCard, { ...track, properties: [], updatedAt }));
		expect(html).toContain(">Stale</span>");
		expect(html).toContain("No update time");
		expect(html).not.toContain("<time ");
		expect(html).not.toContain("<dl");
		expect(html).not.toContain("<footer");
	}
});
