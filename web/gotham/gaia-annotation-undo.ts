import type { MapAnnotation } from "./gaia-content";

export const undoAnnotationRemoval = (current: MapAnnotation[], original: MapAnnotation[], removed: MapAnnotation[]) => {
	const byId = new Map(current.map(item => [item.id, item]));
	for (const item of removed) if (!byId.has(item.id)) byId.set(item.id, item);
	const restored = original.flatMap(item => {
		const value = byId.get(item.id);
		if (!value) return [];
		byId.delete(item.id);
		return [value];
	});
	return [...restored, ...byId.values()];
};
