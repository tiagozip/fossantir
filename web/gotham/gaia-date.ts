export const isMapDay = (value: unknown): value is string => {
	if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const time = Date.parse(value);
	return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};

export const utcMapDay = (value: unknown): string | undefined => {
	if (typeof value !== "string") return undefined;
	const prefix = value.slice(0, 10);
	if (!isMapDay(prefix)) return undefined;
	if (value.length === 10) return prefix;
	const timestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(value);
	if (!timestamp) return undefined;
	const time = Date.parse(`${value.replace(" ", "T")}${timestamp[1] ? "" : "Z"}`);
	if (!Number.isFinite(time)) return undefined;
	const day = new Date(time).toISOString().split("T")[0];
	return isMapDay(day) ? day : undefined;
};

