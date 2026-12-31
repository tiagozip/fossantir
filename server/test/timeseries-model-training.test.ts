import { expect, test } from "bun:test";
import service from "../services/timeseries-model-training";

const instant = (ms: number) => ({ epochSeconds: Math.floor(ms / 1000), offsetNanos: (ms % 1000) * 1e6 });
const pointSet = (points: [number, number][]) => ({
	identifier: { namespace: "codex", id: "point-set" },
	parameterizedConfig: { type: "numeric", numeric: { points: points.map(([t, value]) => ({ timestamp: instant(t), value })) } },
});
const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => body });
	if (!response) throw new Error("unhandled");
	return response;
};
const forecast = (kind: string, points: [number, number][], weights?: [number, number][]) => ({
	type: "forecast",
	forecast: { modelSpecification: { modelType: "curvefit", config: { type: kind, config: kind === "linear" ? { timeScaling: 1000 } : {} } }, features: [], targets: [pointSet(points)], ...(weights ? { sampleWeight: pointSet(weights) } : {}) },
});

test("compile fits a constant and a linear curve from the target points", async () => {
	const constant = await (await call("/timeseries/compile", forecast("constant", [[0, 2], [1000, 4], [2000, 9]]))).json();
	expect(constant.model).toEqual({ type: "constant", fit: { constant: 5 } });
	expect(constant.metadata.num_points).toBe(3);
	const weighted = await (await call("/timeseries/compile", forecast("constant", [[0, 2], [1000, 4]], [[0, 3], [1000, 1]]))).json();
	expect(weighted.model.fit.constant).toBe(2.5);
	const line = await (await call("/timeseries/compile", forecast("linear", [[0, 1], [1000, 3], [2000, 5]]))).json();
	expect(line.model.fit.slope).toBeCloseTo(2);
	expect(line.model.fit.intercept).toBeCloseTo(1);
	expect((await call("/timeseries/compile", forecast("prophet", [[0, 1]]))).status).toBe(400);
});

test("evaluate predicts at the input timestamps with the compiled fit", async () => {
	const computation = [{ type: "uncompiled", uncompiled: forecast("linear", [[0, 1], [1000, 3], [2000, 5]]) }];
	const result = await (await call("/timeseries/evaluate", { computation, inputs: [pointSet([[3000, 0], [4000, 0]])] })).json();
	expect(result.results[0].t).toEqual([3000e6, 4000e6]);
	expect(result.results[0].y[0]).toBeCloseTo(7);
	expect(result.results[0].y[1]).toBeCloseTo(9);
	const flat = [{ type: "uncompiled", uncompiled: forecast("constant", [[0, 10], [1000, 20]]) }];
	const second = await (await call("/timeseries/evaluate", { computation: flat, inputs: [pointSet([[5000, 0]])] })).json();
	expect(second.results[0]).toEqual({ t: [5000e6], y: [15] });
	expect((await call("/timeseries/evaluate", { computation: [], inputs: [] })).status).toBe(400);
});

test("metrics compute regression errors, weighted and unweighted", async () => {
	const request = { metricsType: "regression", actual: pointSet([[0, 1], [1, 2], [2, 3]]), predicted: pointSet([[0, 1], [1, 3], [2, 5]]), sampleWeight: pointSet([[0, 0], [1, 1], [2, 1]]) };
	const { metrics } = await (await call("/timeseries/metrics", request)).json();
	expect(metrics.type).toBe("regression");
	expect(metrics.unweighted.meanAbsoluteError).toBeCloseTo(1);
	expect(metrics.unweighted.meanSquaredError).toBeCloseTo(5 / 3);
	expect(metrics.unweighted.maxError).toBe(2);
	expect(metrics.weighted.meanAbsoluteError).toBeCloseTo(1.5);
	expect(metrics.weighted.meanSquaredError).toBeCloseTo(2.5);
	const series = pointSet([[10, 4], [11, 6], [12, 8]]);
	const perfect = await (await call("/timeseries/metrics", { metricsType: "regression", actual: series, predicted: series })).json();
	expect(perfect.metrics.unweighted).toMatchObject({ meanAbsoluteError: 0, meanSquaredError: 0, rSquared: 1 });
	expect((await call("/timeseries/metrics", { ...request, metricsType: "classification" })).status).toBe(400);
});
