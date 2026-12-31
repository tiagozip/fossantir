export type Tags = Record<string, string>;
export type Tag = { key: string; value: string };
export type Point = { timestamp: number; value: number };
export type Sample = {
	timestamp: number;
	name: string;
	tags: Tags;
	sessionTags: Tags;
	kind: string;
	value: number;
	bounds?: number[];
};
export type Series = { name: string; tags: Tags; points: Point[] };
export type WirePoint = { timestamp: number; value: number | "NaN" };
export type Rings = Record<string, Sample[]>;

export const RING_CAPACITY = 1024;
export const RETENTION_MS = 24 * 60 * 60 * 1000;

export class QueryError extends Error {}

type Expr = Record<string, any>;
type Grid = { from: number; step: number };

export const toTags = (raw: unknown): Tags => {
	const out: Tags = {};
	if (Array.isArray(raw)) {
		for (const tag of raw) {
			if (tag && typeof tag.key === "string") out[tag.key] = String(tag.value ?? "");
		}
		return out;
	}
	if (raw && typeof raw === "object") {
		for (const [key, value] of Object.entries(raw)) out[key] = String(value ?? "");
	}
	return out;
};

export const tagList = (tags: Tags): Tag[] =>
	Object.keys(tags)
		.sort()
		.map((key) => ({ key, value: tags[key] }));

const tagKey = (tags: Tags) => JSON.stringify(tagList(tags));
const seriesKey = (name: string, tags: Tags) => JSON.stringify([name, tagKey(tags)]);
const contains = (tags: Tags, want: Tags) =>
	Object.entries(want).every(([key, value]) => tags[key] === value);

const bucketBounds = (raw: unknown) => {
	if (!Array.isArray(raw)) return undefined;
	const bounds = raw.map(Number);
	if (bounds.length === 0 || !bounds.every((bound) => Number.isFinite(bound))) return undefined;
	return bounds.sort((a, b) => a - b);
};

export const samplesOf = (
	timestamp: number,
	batch: { metrics: any[]; sessionTags?: unknown },
): Sample[] => {
	const sessionTags = toTags(batch.sessionTags);
	const out: Sample[] = [];
	for (const metric of batch.metrics) {
		const kind = metric.update?.type;
		const payload = typeof kind === "string" ? metric.update[kind] : undefined;
		if (!payload || typeof payload !== "object" || payload.update == null) continue;
		const value = Number(payload.update);
		if (!Number.isFinite(value)) continue;
		const sample: Sample = {
			timestamp,
			name: metric.metric,
			tags: toTags(metric.tags),
			sessionTags,
			kind,
			value,
		};
		if (kind === "histogram") sample.bounds = bucketBounds(payload.buckets);
		out.push(sample);
	}
	return out;
};

export const appendSamples = (rings: Rings, incoming: Sample[], now: number) => {
	const cutoff = now - RETENTION_MS;
	for (const sample of incoming) {
		const key = seriesKey(sample.name, sample.tags);
		const ring = rings[key] ?? [];
		ring.push(sample);
		let stale = 0;
		while (stale < ring.length && ring[stale].timestamp < cutoff) stale += 1;
		ring.splice(0, Math.max(ring.length - RING_CAPACITY, stale));
		if (ring.length > 0) rings[key] = ring;
		else delete rings[key];
	}
	return rings;
};

export const ringSamples = (rings: Rings): Sample[] => Object.values(rings).flat();

export const filterBySessionTags = (samples: Sample[], sessionTags: unknown) => {
	const want = toTags(sessionTags);
	if (Object.keys(want).length === 0) return samples;
	return samples.filter((sample) => contains(sample.sessionTags, want));
};

const percentile = (sorted: number[], p: number) =>
	sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1))];

const sortedCopy = (values: number[]) => [...values].sort((a, b) => a - b);

const STATS: Record<string, (sorted: number[], sum: number) => number> = {
	count: (sorted) => sorted.length,
	mean: (sorted, sum) => sum / sorted.length,
	min: (sorted) => sorted[0],
	max: (sorted) => sorted[sorted.length - 1],
	p50: (sorted) => percentile(sorted, 0.5),
	p75: (sorted) => percentile(sorted, 0.75),
	p95: (sorted) => percentile(sorted, 0.95),
	p99: (sorted) => percentile(sorted, 0.99),
};

const histogramBuckets = (name: string, tags: Tags, group: Sample[]): Series[] => {
	const bounds = group[group.length - 1].bounds ?? [];
	if (bounds.length === 0) return [];
	const labels = [...bounds.map(String), "+Inf"];
	const series: Series[] = labels.map((le) => ({
		name: `${name}.bucket`,
		tags: { ...tags, le },
		points: [],
	}));
	const counts = labels.map(() => 0);
	for (const sample of group) {
		bounds.forEach((bound, index) => {
			if (sample.value <= bound) counts[index] += 1;
		});
		counts[bounds.length] += 1;
		series.forEach((item, index) => {
			item.points.push({ timestamp: sample.timestamp, value: counts[index] });
		});
	}
	return series;
};

export const buildSeries = (samples: Sample[]): Series[] => {
	const groups = new Map<string, Sample[]>();
	for (const sample of [...samples].sort((a, b) => a.timestamp - b.timestamp)) {
		const key = seriesKey(sample.name, sample.tags);
		const group = groups.get(key) ?? [];
		group.push(sample);
		groups.set(key, group);
	}
	const out: Series[] = [];
	for (const group of groups.values()) {
		const { name, tags } = group[0];
		const kind = group[group.length - 1].kind;
		if (kind === "counter" || kind === "meter") {
			let total = 0;
			out.push({
				name,
				tags,
				points: group.map((sample) => {
					total += sample.value;
					return { timestamp: sample.timestamp, value: total };
				}),
			});
			continue;
		}
		out.push({
			name,
			tags,
			points: group.map((sample) => ({ timestamp: sample.timestamp, value: sample.value })),
		});
		if (kind !== "timer" && kind !== "histogram") continue;
		const sorted: number[] = [];
		let sum = 0;
		const derived = Object.keys(STATS).map((stat) => ({
			name: `${name}.${stat}`,
			tags,
			points: [] as Point[],
		}));
		for (const sample of group) {
			let at = sorted.findIndex((value) => value > sample.value);
			if (at < 0) at = sorted.length;
			sorted.splice(at, 0, sample.value);
			sum += sample.value;
			Object.values(STATS).forEach((fn, index) => {
				derived[index].points.push({
					timestamp: sample.timestamp,
					value: fn(sorted, sum),
				});
			});
		}
		out.push(...derived);
		out.push(...histogramBuckets(name, tags, group));
	}
	return out;
};

const resample = (points: Point[], grid: Grid): Point[] => {
	const buckets = new Map<number, Point>();
	for (const point of points) {
		const bucket = Math.floor((point.timestamp - grid.from) / grid.step);
		buckets.set(bucket, {
			timestamp: grid.from + bucket * grid.step,
			value: point.value,
		});
	}
	return [...buckets.values()].sort((a, b) => a.timestamp - b.timestamp);
};

const windowOf = (fn: Expr, kind: string) => {
	const window = Number(fn?.[kind]?.window);
	if (!Number.isFinite(window) || window <= 0) {
		throw new QueryError(`invalid window for ${kind}`);
	}
	return window;
};

const applyFunction = (points: Point[], kind: string, window: number): Point[] => {
	if (kind === "rate") {
		let base = -1;
		return points.map((point) => {
			while (base + 1 < points.length && points[base + 1].timestamp <= point.timestamp - window) {
				base += 1;
			}
			return {
				timestamp: point.timestamp,
				value: point.value - (base >= 0 ? points[base].value : 0),
			};
		});
	}
	let lo = 0;
	let sum = 0;
	return points.map((point, hi) => {
		sum += point.value;
		while (points[lo].timestamp <= point.timestamp - window) {
			sum -= points[lo].value;
			lo += 1;
		}
		return {
			timestamp: point.timestamp,
			value: kind === "rollingSum" ? sum : sum / (hi - lo + 1),
		};
	});
};

const percentileOf = (p: number) => (values: number[]) => percentile(sortedCopy(values), p);

const AGGREGATIONS: Record<string, (values: number[]) => number> = {
	SUM: (values) => values.reduce((acc, value) => acc + value, 0),
	MAX: (values) => Math.max(...values),
	MIN: (values) => Math.min(...values),
	AVG: (values) => values.reduce((acc, value) => acc + value, 0) / values.length,
	COUNT: (values) => values.length,
	P50: percentileOf(0.5),
	P75: percentileOf(0.75),
	P95: percentileOf(0.95),
	P99: percentileOf(0.99),
	RATE: (values) => values.reduce((acc, value) => acc + value, 0),
};

const perSecond = (points: Point[]): Point[] =>
	points.slice(1).map((point, index) => ({
		timestamp: point.timestamp,
		value:
			(point.value - points[index].value) /
			((point.timestamp - points[index].timestamp) / 1000),
	}));

const OPERATORS: Record<string, (a: number, b: number) => number> = {
	DIV: (a, b) => a / b,
	DIVIDE: (a, b) => a / b,
	TIMES: (a, b) => a * b,
	MULTIPLY: (a, b) => a * b,
	PLUS: (a, b) => a + b,
	ADD: (a, b) => a + b,
	MINUS: (a, b) => a - b,
	SUBTRACT: (a, b) => a - b,
};

const aggregate = (expr: Expr, series: Series[], grid: Grid): Series[] => {
	const kind = String(expr.aggregationType).toUpperCase();
	const fn = AGGREGATIONS[kind];
	if (!fn) throw new QueryError(`unsupported aggregation ${expr.aggregationType}`);
	const groupBy: string[] = Array.isArray(expr.groupBy) ? expr.groupBy.map(String) : [];
	const groups = new Map<string, { tags: Tags; name: string; buckets: Map<number, number[]> }>();
	for (const item of series) {
		const tags: Tags = {};
		for (const key of groupBy) {
			if (key in item.tags) tags[key] = item.tags[key];
		}
		const key = tagKey(tags);
		const group = groups.get(key) ?? { tags, name: item.name, buckets: new Map() };
		for (const point of resample(item.points, grid)) {
			const values = group.buckets.get(point.timestamp) ?? [];
			values.push(point.value);
			group.buckets.set(point.timestamp, values);
		}
		groups.set(key, group);
	}
	return [...groups.values()].map((group) => {
		const points = [...group.buckets.entries()]
			.sort((a, b) => a[0] - b[0])
			.map(([timestamp, values]) => ({ timestamp, value: fn(values) }));
		return {
			name: group.name,
			tags: group.tags,
			points: kind === "RATE" ? perSecond(points) : points,
		};
	});
};

type Operand = { scalar: number } | { series: Series[] };

const binary = (
	expr: Expr,
	evaluate: (expr: Expr) => Series[],
	grid: Grid,
): Series[] => {
	const op = OPERATORS[String(expr.operator).toUpperCase()];
	if (!op) throw new QueryError(`unsupported operator ${expr.operator}`);
	const operand = (raw: Expr): Operand => {
		if (raw?.type === "scalar" && Number.isFinite(Number(raw.scalar))) {
			return { scalar: Number(raw.scalar) };
		}
		if (raw?.type === "query" && raw.query) {
			return {
				series: evaluate(raw.query).map((item) => ({
					...item,
					points: resample(item.points, grid),
				})),
			};
		}
		throw new QueryError("invalid binary operand");
	};
	const left = operand(expr.left);
	const right = operand(expr.right);
	if ("scalar" in left && "scalar" in right) return [];
	if ("series" in left && "scalar" in right) {
		const scalar = right.scalar;
		return left.series.map((item) => ({
			...item,
			points: item.points.map((p) => ({ ...p, value: op(p.value, scalar) })),
		}));
	}
	if ("scalar" in left && "series" in right) {
		const scalar = left.scalar;
		return right.series.map((item) => ({
			...item,
			points: item.points.map((p) => ({ ...p, value: op(scalar, p.value) })),
		}));
	}
	if (!("series" in left) || !("series" in right)) return [];
	const out: Series[] = [];
	for (const l of left.series) {
		for (const r of right.series) {
			if (!contains(l.tags, r.tags)) continue;
			const byTime = new Map(r.points.map((p) => [p.timestamp, p.value]));
			const points = l.points.flatMap((p) => {
				const other = byTime.get(p.timestamp);
				return other === undefined
					? []
					: [{ timestamp: p.timestamp, value: op(p.value, other) }];
			});
			out.push({ name: l.name, tags: l.tags, points });
		}
	}
	return out;
};

const evaluateExpr = (expr: Expr, all: Series[], grid: Grid): Series[] => {
	const evaluate = (inner: Expr) => evaluateExpr(inner, all, grid);
	switch (expr?.type) {
		case "series": {
			const name = expr.series?.metricName;
			if (typeof name !== "string") throw new QueryError("series requires metricName");
			const want = toTags(expr.series.tags);
			return all.filter((item) => item.name === name && contains(item.tags, want));
		}
		case "function": {
			const kind = expr.function?.functionType?.type;
			if (kind !== "rate" && kind !== "rollingAvg" && kind !== "rollingSum") {
				throw new QueryError(`unsupported function ${kind}`);
			}
			const window = windowOf(expr.function.functionType, kind);
			return evaluate(expr.function.subQuery).map((item) => ({
				...item,
				points: applyFunction(item.points, kind, window),
			}));
		}
		case "aggregation":
			return aggregate(
				expr.aggregation ?? {},
				evaluate(expr.aggregation?.subQuery),
				grid,
			);
		case "binaryOperation":
			return binary(expr.binaryOperation ?? {}, evaluate, grid);
		default:
			throw new QueryError(`unsupported query expression ${expr?.type}`);
	}
};

export const wirePoints = (points: Point[]): WirePoint[] =>
	points.map((point) => ({
		timestamp: point.timestamp,
		value: Number.isFinite(point.value) ? point.value : "NaN",
	}));

const clip = (points: Point[], from: number | undefined, to: number | undefined) =>
	points.filter(
		(point) =>
			(from === undefined || point.timestamp >= from) &&
			(to === undefined || point.timestamp < to),
	);

const bound = (raw: unknown) => {
	if (raw == null) return undefined;
	const value = Number(raw);
	return Number.isFinite(value) ? value : undefined;
};

export const seriesWithin = (samples: Sample[], fromRaw: unknown, toRaw: unknown) => {
	const from = bound(fromRaw);
	const to = bound(toRaw);
	return buildSeries(
		samples.filter((sample) => to === undefined || sample.timestamp < to),
	)
		.map((item) => ({ ...item, points: clip(item.points, from, to) }))
		.filter((item) => item.points.length > 0);
};

export const evaluateQuery = (
	samples: Sample[],
	request: {
		queryExpression?: Expr;
		fromInclusive?: unknown;
		toExclusive?: unknown;
		stepSize?: unknown;
	},
): Series[] => {
	const from = bound(request.fromInclusive);
	const to = bound(request.toExclusive);
	if (!request.queryExpression) return seriesWithin(samples, from, to);
	const step = request.stepSize == null ? 30000 : Number(request.stepSize);
	if (!Number.isFinite(step) || step <= 0) throw new QueryError("stepSize must be positive");
	const grid = { from: from ?? 0, step };
	const all = buildSeries(samples.filter((sample) => to === undefined || sample.timestamp < to));
	return evaluateExpr(request.queryExpression, all, grid)
		.map((item) => ({ ...item, points: clip(resample(item.points, grid), from, to) }))
		.filter((item) => item.points.length > 0);
};

type SearchFilter = Expr;

export const matchesFilter = (filter: SearchFilter | undefined, name: string): boolean => {
	if (!filter) return true;
	switch (filter.type) {
		case "name":
			return (typeof filter.name === "string" ? filter.name : filter.name?.name) === name;
		case "and":
			return Array.isArray(filter.and) && filter.and.every((f: Expr) => matchesFilter(f, name));
		case "or":
			return Array.isArray(filter.or) && filter.or.some((f: Expr) => matchesFilter(f, name));
		default:
			throw new QueryError(`unsupported search filter ${filter.type}`);
	}
};
