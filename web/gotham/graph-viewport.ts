export type ViewPoint = { x: number; y: number };

export const fitPoints = (points: ViewPoint[], width: number, height: number) => {
	if (!points.length) return { x: 0, y: 0, k: 1 };
	const xs = points.map((point) => point.x);
	const ys = points.map((point) => point.y);
	const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
	const k = Math.max(0.2, Math.min(1.5, (width - 160) / Math.max(1, x1 - x0), (height - 200) / Math.max(1, y1 - y0)));
	return { x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k, k };
};
