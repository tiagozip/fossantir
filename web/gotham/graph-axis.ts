export const calendarYearStep = (span: number, maximumTicks = 14) => {
	const target = Math.max(1, span / Math.max(1, maximumTicks));
	const power = 10 ** Math.floor(Math.log10(target));
	const factor = [1, 2, 5, 10].find((value) => value * power >= target) ?? 10;
	return factor * power;
};

export const timelineTick = (label: string, index: number, count: number, unit: string, width?: number) => {
	const maximumTicks = width === undefined ? 14 : Math.max(1, Math.min(14, Math.floor(width / 48)));
	if (unit !== "years") return index % Math.max(1, Math.ceil(count / Math.min(12, maximumTicks))) === 0 ? label : "";
	const year = Number(label);
	if (!Number.isFinite(year)) return "";
	const step = calendarYearStep(Math.max(0, count - 1), maximumTicks);
	const first = year - index;
	const firstTick = Math.ceil(first / step) * step;
	if (firstTick > first + count - 1) return index === 0 ? label : "";
	return year % step === 0 ? label : "";
};

export const countAxis = (maximum: number) => {
	const peak = Number.isFinite(maximum) ? Math.max(1, maximum) : 1;
	const raw = peak / 3;
	const power = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
	const step = ([1, 2, 5, 10].find((value) => value * power >= raw) ?? 10) * power;
	const ceiling = Math.ceil(peak / step) * step;
	return { ceiling, ticks: Array.from({ length: Math.floor(ceiling / step) + 1 }, (_, index) => index * step) };
};
