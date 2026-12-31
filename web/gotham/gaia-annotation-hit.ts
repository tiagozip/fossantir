import type { MapAnnotation } from "./gaia-content";
import type { Projector } from "./map-view";

export const hitAnnotation = (annotations: MapAnnotation[], point: [number, number], project: Projector["project"]): MapAnnotation | undefined => {
	const [px, py] = project(...point);
	if (!Number.isFinite(px) || !Number.isFinite(py)) return;
	for (const annotation of [...annotations].reverse()) {
		const vertices = annotation.coords.map(vertex => project(...vertex));
		if (vertices.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) continue;
		if (annotation.kind === "point") {
			if (Math.hypot(vertices[0][0] - px, vertices[0][1] - py) <= 8) return annotation;
			continue;
		}
		let inside = false;
		const segments = annotation.kind === "polygon" ? vertices.length : vertices.length - 1;
		for (let i = 0; i < segments; i++) {
			const [x1, y1] = vertices[i];
			const [x2, y2] = vertices[(i + 1) % vertices.length];
			const dx = x2 - x1;
			const dy = y2 - y1;
			const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)));
			if (Math.hypot(px - x1 - t * dx, py - y1 - t * dy) <= 6) return annotation;
			if (annotation.kind === "polygon" && (y1 > py) !== (y2 > py) && px < (x2 - x1) * (py - y1) / (y2 - y1) + x1) inside = !inside;
		}
		if (inside) return annotation;
	}
};
