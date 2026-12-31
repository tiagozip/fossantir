import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TrackFeedNotice, TrackPanelState, TrackPrefsNotice } from "../../web/gotham/gaia-track-states";

test("my objects load failure offers one recoverable retry", () => {
	const html = renderToStaticMarkup(<TrackPrefsNotice onRetry={() => {}} />);
	expect(html).toContain('role="alert"');
	expect(html).toContain("Could not load my objects.");
	expect(html).toContain("Try again");
	const pending = renderToStaticMarkup(<TrackPrefsNotice loading onRetry={() => {}} />);
	expect(pending).toContain("Retrying my objects");
	expect(pending).toContain('aria-busy="true"');
	expect(pending).toContain("disabled");
	expect(renderToStaticMarkup(<TrackPrefsNotice />)).not.toContain("Try again");
});

test("retained cards expose refresh failure with a retry rather than silently hiding it", () => {
	const html = renderToStaticMarkup(<TrackFeedNotice error="Feed timed out" onRetry={() => {}} />);
	expect(html).toContain('role="alert"');
	expect(html).toContain("Feed timed out");
	expect(html).toContain("Showing the last received positions.");
	expect(html).toContain("Try again");
	expect(html).not.toContain("No tracks to show");
});

test("retry keeps prior cards visible and disables duplicate retry while pending", () => {
	const html = renderToStaticMarkup(<TrackFeedNotice error="Feed timed out" loading onRetry={() => {}} />);
	expect(html).toContain("Retrying updates");
	expect(html).toContain('<output aria-busy="true">Retrying updates</output>');
	expect(html).toContain("disabled");
	expect(renderToStaticMarkup(<TrackFeedNotice loading />)).toContain('aria-busy="true"');
	expect(renderToStaticMarkup(<TrackFeedNotice />)).toBe("");
});

test("loading announces progress without suggesting the source is empty", () => {
	const html = renderToStaticMarkup(<TrackPanelState loading onAddLayer={() => {}} />);
	expect(html).toContain("<output");
	expect(html).toContain('aria-busy="true"');
	expect(html).toContain("Loading tracks");
	expect(html).not.toContain("No tracks");
	expect(html).not.toContain("Add live layer");
});

test("an error takes precedence over loading and offers one retry", () => {
	const html = renderToStaticMarkup(<TrackPanelState loading error="Feed request failed" onRetry={() => {}} />);
	expect(html).toContain('role="alert"');
	expect(html).toContain("Feed request failed");
	expect(html).toContain("Try again");
	expect(html).toContain("disabled");
	expect(html).toContain("Retrying updates");
	expect(html).not.toContain("Loading tracks");
});

test("filtered empty state offers clearing filters instead of adding data", () => {
	const html = renderToStaticMarkup(<TrackPanelState filtered onClear={() => {}} onAddLayer={() => {}} />);
	expect(html).toContain("No matching tracks");
	expect(html).toContain("Clear filters");
	expect(html).not.toContain("Add live layer");
});

test("card states distinguish pointer hover, action focus and map following", async () => {
	const css = await Bun.file(new URL("../../web/gotham/gaia-track-states.css", import.meta.url)).text();
	expect(css).toContain(".gx-track-panel .gx-track-card:hover");
	expect(css).toContain(".gx-track-panel .gx-track-card:focus-within");
	expect(css).toContain(".gx-track-panel .gx-track-card-selected");
	expect(css).toContain('.gx-track-context[data-following="true"] .gx-track-card');
	expect(css).toContain("inset 3px 0 #4c90f0");
});

test("keyboard focus styling covers panel controls without changing unrelated apps", async () => {
	const css = await Bun.file(new URL("../../web/gotham/gaia-track-states.css", import.meta.url)).text();
	expect(css).toContain(".gx-track-panel button:focus-visible");
	expect(css).toContain(".gx-track-panel input:focus-visible");
	expect(css).toContain("outline: 2px solid #8abbff");
});

test("empty feed explains how to populate tracks and hides unavailable actions", () => {
	const html = renderToStaticMarkup(<TrackPanelState onAddLayer={() => {}} />);
	expect(html).toContain("No tracks to show");
	expect(html).toContain("Add live layer");
	expect(html).not.toContain("Clear filters");
	const readonly = renderToStaticMarkup(<TrackPanelState error="No access" />);
	expect(readonly).not.toContain("Try again");
});
