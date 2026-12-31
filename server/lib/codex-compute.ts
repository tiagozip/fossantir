import { convert } from "./codex-units";

type Instant = { epochSeconds: number; offsetNanos: number };
type Duration = { seconds: number; subsecondNanos: number };
export type Point = { t: number; v: number | string };
export type Node = {
	identifier?: { id?: string; namespace?: string };
	children?: Node[];
	parameterizedConfig?: Record<string, any>;
};

export class ComputeError extends Error {
	constructor(
		readonly errorName: string,
		message: string,
	) {
		super(message);
	}
}

export const toInstant = (ms: number): Instant => {
	const epochSeconds = Math.floor(ms / 1000);
	return { epochSeconds, offsetNanos: Math.floor((ms - epochSeconds * 1000) * 1e6) };
};

export const fromInstant = (value: Instant | undefined) =>
	value ? Math.floor(value.epochSeconds * 1000 + value.offsetNanos / 1e6) : 0;

const durationMs = (value: Duration | undefined) =>
	value ? value.seconds * 1000 + value.subsecondNanos / 1e6 : 0;

const unsupported = (message: string) =>
	new ComputeError("HubComputationService:UnsupportedComputation", message);

const idOf = (node: Node) => node.identifier?.id ?? "";

const numeric = (points: Point[]) => {
	for (const point of points)
		if (typeof point.v !== "number")
			throw new ComputeError(
				"HubComputationService:InvalidChildOutput",
				"expected a numeric series but found an enum series",
			);
	return points as { t: number; v: number }[];
};

const sample = (
	points: { t: number; v: number }[],
	at: number,
	rule: { before?: string; after?: string; internal?: string },
) => {
	if (points.length === 0) return undefined;
	const exact = points.find((p) => p.t === at);
	if (exact) return exact.v;
	if (at < points[0].t) return rule.before === "NEAREST" ? points[0].v : undefined;
	const last = points[points.length - 1];
	if (at > last.t) return rule.after === "NEAREST" ? last.v : undefined;
	let index = 0;
	while (points[index + 1].t < at) index++;
	const lo = points[index];
	const hi = points[index + 1];
	if (rule.internal === "PREVIOUS") return lo.v;
	if (rule.internal === "NEAREST") return at - lo.t <= hi.t - at ? lo.v : hi.v;
	if (rule.internal === "LINEAR" || rule.internal === undefined)
		return lo.v + ((hi.v - lo.v) * (at - lo.t)) / (hi.t - lo.t);
	return undefined;
};

export type Formula = (
	closure: any,
	args: (number | undefined)[],
	t: number,
) => unknown;

export type Context = {
	formula: Formula;
	series: (seriesId: string) => Node | undefined;
	depth?: number;
};

const maxNodeDepth = 1000;

export const assertNodeDepth = (root: Node) => {
	const stack: [Node, number][] = [[root, 0]];
	for (let entry = stack.pop(); entry; entry = stack.pop()) {
		const [node, level] = entry;
		if (level > maxNodeDepth)
			throw new ComputeError(
				"HubComputationService:InvalidNodeConfig",
				"computation tree nests too deeply",
			);
		if (Array.isArray(node?.children))
			for (const child of node.children) stack.push([child, level + 1]);
	}
};

export const evaluate = (node: Node, context: Context, level = 0): Point[] => {
	if (level > maxNodeDepth)
		throw new ComputeError(
			"HubComputationService:InvalidNodeConfig",
			"computation tree nests too deeply",
		);
	const formula = context.formula;
	const children = node.children ?? [];
	const config = node.parameterizedConfig ?? {};
	switch (idOf(node)) {
		case "point-set": {
			const kind = config.type === "enum" ? "enum" : "numeric";
			const list: { timestamp: Instant; value: number | string }[] =
				config[kind]?.points ?? [];
			return list
				.map((point) => ({ t: fromInstant(point.timestamp), v: point.value }))
				.sort((a, b) => a.t - b.t);
		}
		case "timeseries":
		case "time-series": {
			const definition = context.series(config.seriesId);
			if (!definition) return [];
			const depth = (context.depth ?? 0) + 1;
			if (depth > 32)
				throw new ComputeError(
					"HubComputationService:CycleDetected",
					"derived series nest too deeply",
				);
			return evaluate(definition, { ...context, depth }, level + 1);
		}
		case "unit-conversion": {
			const from = config["unit-from"];
			const to = config["unit-to"];
			const input = numeric(evaluate(children[0], context, level + 1));
			return input.map((p) => {
				const converted = convert(p.v, from, to);
				if (converted === undefined)
					throw new ComputeError(
						"HubComputationService:InvalidNodeConfig",
						`cannot convert ${from} to ${to}`,
					);
				return { t: p.t, v: converted };
			});
		}
		case "dsl-formula": {
			const inputs = children.map((child) => numeric(evaluate(child, context, level + 1)));
			const rules: any[] = Array.isArray(config.interpolation) ? config.interpolation : [];
			const stamps = new Set<number>();
			for (const series of inputs) for (const p of series) stamps.add(p.t);
			const out: Point[] = [];
			for (const t of [...stamps].sort((a, b) => a - b)) {
				const args = inputs.map((series, i) => sample(series, t, rules[i] ?? {}));
				if (args.some((value) => value === undefined)) continue;
				const value = formula(config.dslClosure, args, t);
				if (typeof value === "number" || typeof value === "string") out.push({ t, v: value });
			}
			return out;
		}
		default:
			throw unsupported(
				`node ${node.identifier?.namespace ?? ""}/${idOf(node)} is not supported by this port`,
			);
	}
};

const summarizers = new Set(["statistics", "time-extent", "periodic-histogram"]);

export const isSummarizer = (node: Node) => summarizers.has(idOf(node));

const point = (p: { t: number; v: number }) => ({
	timestamp: toInstant(p.t),
	value: p.v,
});

export const summarize = (node: Node, context: Context) => {
	const config = node.parameterizedConfig ?? {};
	const id = idOf(node);
	const child = node.children?.[0];
	if (!child) throw new ComputeError("HubComputationService:InvalidChildCount", "summarizer needs one child");
	const points = evaluate(child, context);
	if (id === "time-extent") {
		if (points.length === 0) return {};
		return {
			extent: {
				"earliest-timestamp": toInstant(points[0].t),
				"latest-timestamp": toInstant(points[points.length - 1].t),
			},
		};
	}
	const start = fromInstant(config.startTimestamp);
	const end = fromInstant(config.endTimestamp);
	const window = Math.max(1, durationMs(config.windowSize));
	const inRange = points.filter((p) => p.t >= start && p.t < end);
	const before = points.filter((p) => p.t < start).at(-1);
	const after = points.find((p) => p.t >= end);
	const buckets = new Map<number, Point[]>();
	for (const p of inRange) {
		const key = Math.floor((p.t - start) / window);
		buckets.set(key, [...(buckets.get(key) ?? []), p]);
	}
	const ordered = [...buckets.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
	if (id === "statistics") {
		const numBefore = before && typeof before.v === "number" ? { t: before.t, v: before.v } : undefined;
		const numAfter = after && typeof after.v === "number" ? { t: after.t, v: after.v } : undefined;
		return {
			buckets: ordered.map((list) => {
				const values = numeric(list);
				const sum = values.reduce((total, p) => total + p.v, 0);
				const finite = values.filter((p) => !Number.isNaN(p.v));
				const smallest = finite.reduce((a, b) => (b.v < a.v ? b : a), finite[0] ?? values[0]);
				const largest = finite.reduce((a, b) => (b.v > a.v ? b : a), finite[0] ?? values[0]);
				return {
					"earliest-point": point(values[0]),
					"latest-point": point(values[values.length - 1]),
					"smallest-point": point(smallest),
					"largest-point": point(largest),
					mean: Number.isNaN(sum) ? "NaN" : sum / values.length,
					count: values.length,
				};
			}),
			previousPoint: numBefore ? point(numBefore) : undefined,
			nextPoint: numAfter ? point(numAfter) : undefined,
		};
	}
	for (const p of points)
		if (typeof p.v !== "string")
			throw new ComputeError(
				"HubComputationService:InvalidChildOutput",
				"expected an enum series but found a numeric series",
			);
	const enumPoint = (p: Point) => ({ timestamp: toInstant(p.t), value: { enum: p.v } });
	return {
		values: ordered.map((list) => {
			const counts: Record<string, number> = {};
			for (const p of list) counts[p.v as string] = (counts[p.v as string] ?? 0) + 1;
			return {
				value: {
					earliestPoint: enumPoint(list[0]),
					latestPoint: enumPoint(list[list.length - 1]),
					values: counts,
				},
			};
		}),
		previousPoint: before ? enumPoint(before) : undefined,
		nextPoint: after ? enumPoint(after) : undefined,
	};
};
