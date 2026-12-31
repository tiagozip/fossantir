import { isMapDay } from "./gaia-date";

export const timelineBuckets = (dates: string[], count = 96) => {
	const days = dates.map((date) => date.slice(0, 10)).filter(isMapDay).sort();
	if (!days.length) return { days, buckets: [] as { start: string; end: string; count: number }[] };
	const start = Date.parse(days[0]);
	const span = Math.round((Date.parse(days[days.length - 1]) - start) / 86_400_000) + 1;
	const size = Math.max(1, Math.ceil(span / count));
	const buckets = Array.from({ length: Math.ceil(span / size) }, (_, index) => ({
		start: new Date(start + index * size * 86_400_000).toISOString().slice(0, 10),
		end: new Date(start + Math.min(span - 1, (index + 1) * size - 1) * 86_400_000).toISOString().slice(0, 10),
		count: 0,
	}));
	for (const day of days) buckets[Math.floor((Date.parse(day) - start) / (size * 86_400_000))].count++;
	return { days, buckets };
};

export const extendTimelineRange = (
	existing: [string, string] | undefined,
	bucket: [string, string],
): [string, string] => {
	if (!existing) return bucket;
	const bounds = [existing[0], existing[1], bucket[0], bucket[1]].filter(isMapDay).sort();
	return [bounds[0], bounds[bounds.length - 1]];
};
