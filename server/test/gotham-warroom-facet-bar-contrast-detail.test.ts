import { expect, test } from "bun:test";

const luminance = (hex: string) => {
	const channels = hex.match(/[\da-f]{2}/gi)?.map((value) => Number.parseInt(value, 16) / 255) ?? [];
	const [red, green, blue] = channels.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

const contrast = (foreground: string, background: string) => {
	const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
	return (lighter + 0.05) / (darker + 0.05);
};

test("War Room facet bars distinguish the filled proportion from the track", async () => {
	const [tokens, styles] = await Promise.all([
		Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
		Bun.file(new URL("../../web/gotham/warroom.css", import.meta.url)).text(),
	]);
	const variables = new Map(Array.from(tokens.matchAll(/--([\w-]+):\s*(#[\da-f]{6})/gi), ([, name, value]) => [name, value]));
	const track = variables.get("gx-bg-raised");
	const fillBlock = styles.match(/^html\.bp6-dark body\.bp6-dark \.gx-wr-bar span \{([^}]*)\}/m)?.[1];
	const fillToken = fillBlock?.match(/background:\s*var\(--([\w-]+)\)/)?.[1];
	const fill = fillToken ? variables.get(fillToken) : undefined;
	if (!track || !fill) throw new Error("War Room facet bar colors must use Gotham color tokens");
	expect(contrast(fill, track)).toBeGreaterThanOrEqual(3);
});
