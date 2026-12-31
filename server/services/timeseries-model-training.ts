import { evaluate, type Node, type Point } from "../lib/codex-compute";
import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/timeseries";
const numeric = (points: Point[]) => points.flatMap(({ t, v }) => typeof v === "number" && Number.isFinite(v) && Number.isFinite(t) ? [{ t, v }] : []);
const points = (node: Node): Point[] => {
	if (node?.identifier?.id === "time-range") {
		const config = node.parameterizedConfig ?? {};
		const ms = (value: {epochSeconds: number; offsetNanos: number}) => value.epochSeconds * 1000 + value.offsetNanos / 1e6;
		const start = config["start-timestamp"] ?? config.startTimestamp;
		const end = config["end-timestamp"] ?? config.endTimestamp;
		return points(node.children?.[0] as Node).filter(({t}) => (!start || t >= ms(start)) && (!end || t <= ms(end)));
	}
	return evaluate(node, { series: () => undefined, formula: () => { throw new Error("unsupported formula"); } });
};

const fitLinear = (rows: {t: number; v: number}[], weightOf: (t: number) => number, scaling: number) => {
	const sample = rows.map(({t,v}) => ({x: t / scaling, v, w: weightOf(t)})).filter(({w}) => w > 0);
	const w = sample.reduce((sum,row) => sum + row.w, 0);
	if (!w) throw new Error("no usable training points");
	const mx = sample.reduce((sum,row) => sum + row.x*row.w, 0) / w;
	const mv = sample.reduce((sum,row) => sum + row.v*row.w, 0) / w;
	const sxx = sample.reduce((sum,row) => sum + (row.x-mx)**2*row.w, 0);
	const slope = sxx ? sample.reduce((sum,row) => sum + (row.x-mx)*(row.v-mv)*row.w, 0) / sxx : 0;
	return {slope, intercept: mv - slope*mx, timeScaling: scaling};
};

const forecast = (request: any) => {
	const spec = request?.forecast?.modelSpecification;
	const kind = spec?.config?.type;
	if (request?.type !== "forecast" || spec?.modelType !== "curvefit" || !["constant", "linear"].includes(kind) || request.forecast.targets?.length !== 1 || request.forecast.features?.length !== 0)
		throw new Error("only constant and linear curvefit forecasts with one target are supported");
	const rows = numeric(points(request.forecast.targets[0]));
	const weights = request.forecast.sampleWeight && new Map(numeric(points(request.forecast.sampleWeight)).map(({t,v}) => [t,v]));
	const weightOf = (t: number) => {
		const weight = weights ? weights.get(t) ?? 0 : 1;
		if (weight < 0) throw new Error("negative sample weight");
		return weight;
	};
	const metadata = {num_points: rows.length};
	if (kind === "linear") {
		const scaling = Number(spec.config.config?.timeScaling) > 0 ? Number(spec.config.config.timeScaling) : 1;
		const fit = fitLinear(rows, weightOf, scaling);
		return { model: {type: "linear", fit}, predict: (t: number) => fit.slope * (t / scaling) + fit.intercept, metadata, computationGraph: null, rows };
	}
	const totals = rows.reduce(({count,sum}, {t,v}) => ({count: count + weightOf(t), sum: sum + v * weightOf(t)}), {count: 0, sum: 0});
	if (!totals.count || !Number.isFinite(totals.sum)) throw new Error("no usable training points");
	const constant = totals.sum / totals.count;
	return { model: {type: "constant", fit: {constant}}, predict: () => constant, metadata, computationGraph: null, rows };
};

const regression = (actual: Point[], predicted: Point[], weights?: Map<number,number>) => {
	const byTime = new Map(numeric(predicted).map(({t,v}) => [t,v]));
	const rows = numeric(actual).flatMap(({t,v}) => {
		const estimate = byTime.get(t);
		const weight = weights ? weights.get(t) ?? 0 : 1;
		if (weight < 0) throw new Error("negative sample weight");
		return estimate === undefined || !weight ? [] : [{actual: v, error: Math.abs(v - estimate), weight}];
	});
	const weight = rows.reduce((sum,row) => sum + row.weight, 0);
	if (!weight) throw new Error("no aligned samples");
	const avg = (f: (row: typeof rows[number]) => number) => rows.reduce((sum,row) => sum + f(row)*row.weight,0)/weight;
	const mean = avg(row => row.actual);
	const variance = avg(row => (row.actual - mean)**2);
	const mse = avg(row => row.error**2);
	return {meanAbsoluteError: avg(row => row.error), meanSquaredError: mse, rSquared: variance ? 1 - mse / variance : mse ? 0 : 1,
		maxError: rows.reduce((max,row) => Math.max(max,row.error),0)};
};

export default {
	name: "timeseries-model-training",
	prefix,
	async handle({method,path,body}) {
		if (method !== "POST") return undefined;
		const op = path.slice(prefix.length);
		if (!["/compile", "/evaluate", "/metrics"].includes(op)) return undefined;
		const request = await body();
		try {
			if (op === "/compile") {
				const { model, metadata, computationGraph } = forecast(request);
				return json({ model, metadata, computationGraph });
			}
			if (op === "/evaluate") {
				if (!Array.isArray(request?.computation) || !request.computation.length || !Array.isArray(request.inputs)) throw new Error("computation and inputs are required");
				const inputs = request.inputs.flatMap((node: Node) => points(node));
				return json({results: request.computation.map((entry: any) => {
					if (entry?.type !== "uncompiled") throw new Error("unsupported computation");
					const { predict, rows } = forecast(entry.uncompiled);
					const stamps = [...new Set((inputs.length ? inputs : rows).map(({t}) => t))].sort((a,b) => a-b);
					return {t: stamps.map(t => t * 1e6), y: stamps.map(predict)};
				})});
			}
			if (String(request?.metricsType).toLowerCase() !== "regression") throw new Error("only regression metrics are supported");
			const actual = points(request.actual);
			const predicted = points(request.predicted);
			const weights = request.sampleWeight && new Map(numeric(points(request.sampleWeight)).map(({t,v}) => [t,v]));
			return json({metrics: {type: "regression", unweighted: regression(actual, predicted), weighted: regression(actual, predicted, weights)}});
		} catch (error) {
			return invalidArgument("Default:InvalidArgument", {reason: error instanceof Error ? error.message : String(error)});
		}
	},
} satisfies Service;
