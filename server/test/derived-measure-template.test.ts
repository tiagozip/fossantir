import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import type { Service } from "../router";
import formula, { opusDerivedMeasureTemplate } from "../services/derived-measure-template";
import catalogSeries from "../services/series-catalog";

beforeAll(migrate);
const call = async (service: Service, method: string, path: string, input: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path.startsWith("/derived-measure-template/") ? path.slice("/derived-measure-template".length) : path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input });
	if (!response) throw new Error(`unhandled ${method} ${url.pathname}`);
	return response;
};
test("formula parsing validates syntax and resolves catalog measures", async () => {
	await call(catalogSeries, "POST", "/batch-upsert", { series: { "ri.time-series.main.series.temperature": { name: "temperature", valueType: "NUMERIC" } } });
	const valid = await (await call(formula, "POST", "/derived-measure-template/parse-formula", { formula: "temperature * 1.8 + 32", rootObjectRids: [] })).json();
	expect(valid).toEqual({
		formula: "temperature * 1.8 + 32",
		missingMeasures: [],
		parameters: { type: "noRootObjects", noRootObjects: { parameters: { temperature: { type: "seriesChannelResolution", seriesChannelResolution: { seriesId: "ri.time-series.main.series.temperature", isEnum: false } } } } },
		returnType: "NUMBER",
	});
	const missing = await (await call(formula, "POST", "/derived-measure-template/parse-formula", { formula: "unknown + 1" })).json();
	expect(missing.missingMeasures).toEqual(["unknown"]);
	expect((await call(formula, "POST", "/derived-measure-template/parse-formula", { formula: "1 +" })).status).toBe(400);
	await call(catalogSeries, "POST", "/batch-upsert", { series: { unknown: { seriesIdentifier: "unknown", valueType: "NUMERIC" } } });
	const resolved = await (await call(formula, "POST", "/derived-measure-template/parse-formula", { formula: "unknown + 1" })).json();
	expect(resolved.missingMeasures).toEqual([]);
	expect(resolved.parameters.noRootObjects.parameters.unknown.seriesChannelResolution.seriesId).toBe("unknown");
	const local = await (await call(opusDerivedMeasureTemplate, "POST", "/derived-measure-template/parse-formula", { formula: "var x = 3; x * 2" })).json();
	expect(local.missingMeasures).toEqual([]);
});

