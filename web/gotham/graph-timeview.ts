export type TimeView = { from: number; to: number };

const clamp = (view: TimeView, total: number): TimeView => {
	const span = Math.max(1, Math.min(total, view.to - view.from + 1));
	const from = Math.max(0, Math.min(total - span, Math.round(view.from)));
	return { from, to: from + span - 1 };
};

export const fullTimeView = (total: number): TimeView => ({ from: 0, to: Math.max(0, total - 1) });

export const zoomTimeView = (view: TimeView, total: number, focus: number, factor: number): TimeView => {
	if (total < 1) return fullTimeView(total);
	const span = view.to - view.from + 1;
	const next = Math.max(1, Math.min(total, Math.round(span / factor)));
	if (next === span) return clamp(view, total);
	const share = span > 1 ? (focus - view.from) / (span - 1) : 0.5;
	return clamp({ from: focus - share * (next - 1), to: focus - share * (next - 1) + next - 1 }, total);
};

export const panTimeView = (view: TimeView, total: number, bins: number): TimeView => clamp({ from: view.from + bins, to: view.to + bins }, total);

export const timeViewBin = (view: TimeView, fraction: number) => {
	const span = view.to - view.from + 1;
	return Math.max(view.from, Math.min(view.to, view.from + Math.floor(fraction * span)));
};
