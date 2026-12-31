import type { Obj } from "./api";

export const aggregates = ["Sum", "Average", "Min", "Max", "Count", "Unique count"] as const;
export type Aggregate = (typeof aggregates)[number];

export const chartStatistic = (objects: Obj[], key: string, operation: Aggregate): number | undefined => {
	const values = objects.map((object) => object[key]).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
	if (operation === "Count") return values.length;
	if (operation === "Unique count") return new Set(values).size;
	if (!values.length) return undefined;
	if (operation === "Min") return values.reduce((a, b) => Math.min(a, b));
	if (operation === "Max") return values.reduce((a, b) => Math.max(a, b));
	const sum = values.reduce((a, b) => a + b, 0);
	return operation === "Average" ? sum / values.length : sum;
};
