import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);

test("Gaia track panel frame has a stable map-adjacent layout", async () => {
	const component = await readFile(new URL("web/gotham/gaia-track-frame.tsx", root), "utf8");
	const css = await readFile(new URL("web/gotham/gotham.css", root), "utf8");

	expect(component).toContain('className="gx-track-panel"');
	expect(component).toContain('className="gx-track-panel-scroll"');
	expect(component).toContain('aria-label="Track list"');
	expect(component).toContain('aria-label="Track notice"');
	expect(component).toContain('placeholder="Search tracks"');
	expect(component).toContain('<TrackFrameIcon label="Tracks" name="locate" />');
	expect(component).toContain('<TrackFrameIcon label="Track list" name="layers" />');
	expect(component).toContain("{toolbar}");
	expect(component).toContain("{footer}");
	expect(css).toMatch(/\.gx-track-panel \{\s*width: 316px;/);
	expect(css).toMatch(/\.gx-track-panel-head \{[\s\S]*?height: 40px;/);
	expect(css).toMatch(/\.gx-track-panel-tools \{[\s\S]*?height: 40px;/);
	expect(css).toMatch(/\.gx-track-panel-scroll \{[\s\S]*?overflow-y: auto;/);
});
