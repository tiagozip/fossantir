import { expect, test } from "bun:test";

const cssPath = new URL("../../web/gotham/chat.css", import.meta.url);

test("Europa typing cadence preserves the measured trough, hold and stagger", async () => {
	const css = await Bun.file(cssPath).text();
	const keyframes = css.match(/@keyframes gx-ch-europa-dot \{([\s\S]*?)\n\}/)?.[1];
	expect(keyframes).toBeDefined();
	const stops = Array.from((keyframes ?? "").matchAll(/([\d%,\s]+)\{\s*opacity:\s*([\d.]+);\s*\}/g)).flatMap((match) => match[1].split(",").map((offset) => ({ offset: Number.parseFloat(offset) / 100, opacity: Number(match[2]) }))).sort((a, b) => a.offset - b.offset);
	expect(stops).toEqual([{ offset: 0, opacity: 1 }, { offset: 0.14, opacity: 0.62 }, { offset: 0.28, opacity: 1 }, { offset: 1, opacity: 1 }]);
	expect(css).toMatch(/\.gx-ch-typing-europa \.gx-ch-typing-dots i \{[^}]*animation: gx-ch-europa-dot 1\.4s ease-in-out infinite;/);
	expect(css).toMatch(/\.gx-ch-typing-europa \.gx-ch-typing-dots i:nth-child\(2\) \{\s*animation-delay: 0\.167s;/);
	expect(css).toMatch(/\.gx-ch-typing-europa \.gx-ch-typing-dots i:nth-child\(3\) \{\s*animation-delay: 0\.334s;/);
});
