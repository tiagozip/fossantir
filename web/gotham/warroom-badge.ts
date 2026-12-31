export const badgeInk = (color: string) => {
	const hex = color.match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1];
	if (!hex) return "#fff";
	const digits = hex.length === 3 ? [...hex].map((digit) => digit.repeat(2)) : hex.match(/.{2}/g) ?? [];
	const [red, green, blue] = digits.map((digit) => {
		const value = Number.parseInt(digit, 16) / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	});
	const brightness = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
	return brightness <= 0.179 ? "#fff" : "#1c2127";
};
