export type LayerAppearance = { symbol: "default" | "circle" | "square" | "cube"; size?: number; labels: string[] };

export const MAP_MARKER_SIZE_MIN = 4;
export const MAP_MARKER_SIZE_MAX = 40;

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
	value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export const restoreMapLayerAppearances = (value: unknown): Record<string, LayerAppearance> => {
	const appearances: Record<string, LayerAppearance> = Object.create(null);
	if (!Array.isArray(value)) return appearances;
	for (const entry of value) {
		const layer = asRecord(entry);
		if (typeof layer?.type !== "string" || !layer.type.trim()) continue;
		const appearance = asRecord(layer.appearance);
		if (!appearance) continue;
		const { symbol, size, labels } = appearance;
		appearances[layer.type] = {
			symbol: symbol === "circle" || symbol === "square" || symbol === "cube" ? symbol : "default",
			...(typeof size === "number" && size >= MAP_MARKER_SIZE_MIN && size <= MAP_MARKER_SIZE_MAX ? { size } : {}),
			labels: Array.isArray(labels) ? [...new Set(labels.filter((key): key is string => typeof key === "string" && !!key.trim()))] : [],
		};
	}
	return appearances;
};

const scalarLabel = (value: unknown): string => {
	if (typeof value === "string") return value.trim();
	if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return String(value);
	return "";
};

export const appearanceLabel = (object: Record<string, unknown>, appearance?: LayerAppearance): string => {
	if (!appearance) return "";
	return appearance.labels.map((key) => {
		if (!Object.hasOwn(object, key)) return "";
		const value = object[key];
		return Array.isArray(value) ? value.map(scalarLabel).filter(Boolean).join(", ") : scalarLabel(value);
	}).filter(Boolean).join(" · ");
};
