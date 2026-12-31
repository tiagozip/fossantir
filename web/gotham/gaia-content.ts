export type MapAnnotation = { id: string; kind: "point" | "line" | "polygon"; coords: [number, number][]; label: string; color: string };

export const restoreMapAnnotations = (value: unknown): MapAnnotation[] => {
	if (!Array.isArray(value)) return [];
	return value.flatMap((entry) => {
		if (!entry || typeof entry !== "object") return [];
		const item = entry as Record<string, unknown>;
		if (typeof item.id !== "string" || !["point", "line", "polygon"].includes(String(item.kind))) return [];
		if (typeof item.label !== "string" || typeof item.color !== "string" || !Array.isArray(item.coords)) return [];
		const coords = item.coords as unknown[];
		if (!coords.every((point) => Array.isArray(point) && point.length === 2 && point.every((v) => typeof v === "number" && Number.isFinite(v)))) return [];
		if (coords.length < (item.kind === "polygon" ? 3 : item.kind === "line" ? 2 : 1)) return [];
		return [{ id: item.id, kind: item.kind as MapAnnotation["kind"], coords: coords as [number, number][], label: item.label, color: item.color }];
	});
};

export const restoreMapLayerVisibility = (value: unknown): { type: string; visible: boolean }[] => {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is { type: string; visible: boolean } => item && typeof item.type === "string" && typeof item.visible === "boolean");
};

export const restoreMapLayerLocks = (value: unknown): Set<string> => {
	if (!Array.isArray(value)) return new Set();
	return new Set(value.flatMap((item) => (item && typeof item.type === "string" && item.locked === true ? [item.type] : [])));
};

export const restoreMapLayerNames = (value: unknown): Record<string, string> => {
	if (!Array.isArray(value)) return {};
	return Object.fromEntries(value.flatMap((item) => (item && typeof item.type === "string" && typeof item.name === "string" && item.name.trim() ? [[item.type, item.name.trim().slice(0, 200)]] : [])));
};

export const restoreMapLayerDescriptions = (value: unknown): Record<string, string> => {
	if (!Array.isArray(value)) return {};
	return Object.fromEntries(value.flatMap((item) => (item && typeof item.type === "string" && typeof item.description === "string" && item.description.trim() ? [[item.type, item.description.trim().slice(0, 2000)]] : [])));
};

export const applyMapLayerVisibility = <T extends { type: { apiName: string }; visible: boolean }>(layers: T[], states: { type: string; visible: boolean }[]) =>
	layers.map((layer) => ({ ...layer, visible: states.find((state) => state.type === layer.type.apiName)?.visible ?? layer.visible }));

export const restoreMapLiveSources = (value: unknown): string[] => Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && !!id) : [];
