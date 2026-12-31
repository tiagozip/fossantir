export type PassLike = { id: number; start: number; end: number; peak: number; elevation: number };
export type PassBar = { id: number; start: number; peak: number; left: number; width: number };
export type TimeCommand = { kind: "play" } | { kind: "live" } | { kind: "step"; ms: number } | { kind: "speed"; step: number } | { kind: "edge"; edge: "start" | "end" };

export const sensorTypes = ["MSI", "SAR", "HSI", "EO"];

export const plannerIds = <T extends { id: number; sensor?: string }>(sats: T[], visible: boolean[], sensors: string[]) =>
	sats.filter((s, i) => visible[i] && s.sensor && (!sensors.length || sensors.includes(s.sensor))).map((s) => s.id);

export const passBars = (passes: PassLike[], windowStart: number, windowMs: number): PassBar[] => {
	const out: PassBar[] = [];
	for (const p of passes) {
		const end = Math.max(p.end, p.start + windowMs / 600);
		if (end <= windowStart || p.start >= windowStart + windowMs) continue;
		const left = ((Math.max(p.start, windowStart) - windowStart) / windowMs) * 100;
		const right = ((Math.min(end, windowStart + windowMs) - windowStart) / windowMs) * 100;
		out.push({ id: p.id, start: p.start, peak: p.peak, left, width: Math.max(0.35, right - left) });
	}
	return out;
};

export const timeCommand = (key: string, shift: boolean): TimeCommand | undefined => {
	if (key === " " || key === "Spacebar") return { kind: "play" };
	if (key === "l" || key === "L") return { kind: "live" };
	if (key === "ArrowRight") return { kind: "step", ms: shift ? 3_600_000 : 60_000 };
	if (key === "ArrowLeft") return { kind: "step", ms: shift ? -3_600_000 : -60_000 };
	if (key === "ArrowUp") return { kind: "speed", step: 1 };
	if (key === "ArrowDown") return { kind: "speed", step: -1 };
	if (key === "Home") return { kind: "edge", edge: "start" };
	if (key === "End") return { kind: "edge", edge: "end" };
	return undefined;
};

export const nextSpeed = (speeds: number[], current: number, step: number) => {
	const at = speeds.indexOf(current);
	const base = at < 0 ? 0 : at;
	return speeds[Math.max(0, Math.min(speeds.length - 1, base + step))];
};

export const editableTarget = (target: EventTarget | null) => {
	const el = target as HTMLElement | null;
	if (!el?.closest) return false;
	return !!el.closest("input, textarea, select, button, a[href], [contenteditable]:not([contenteditable='false']), [role='button'], [role='menuitem'], [role='slider'], [role='dialog']");
};
