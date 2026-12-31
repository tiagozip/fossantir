const tile = "#383e47";

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

const luminance = (rgb: number[]) => {
	const [r, g, b] = rgb.map((v) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
};

const ratio = (a: number[], b: number[]) => {
	const x = luminance(a);
	const y = luminance(b);
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const hex6 = /^#[0-9a-f]{6}$/i;

export const legibleGlyphColor = (color: string, background = tile) => {
	if (!hex6.test(color)) return color;
	const base = channels(color);
	const back = channels(background);
	if (ratio(base, back) >= 3) return color;
	for (let step = 1; step <= 20; step++) {
		const t = step / 20;
		const mixed = base.map((v) => Math.round(v + (255 - v) * t));
		if (ratio(mixed, back) >= 3) return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
	}
	return "#ffffff";
};
