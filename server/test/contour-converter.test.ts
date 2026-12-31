import { expect, test } from "bun:test";
import { translateGraph } from "../lib/pbx-translate";
import { registerExtraSeed } from "../lib/seed-extra";
import { execute } from "../query/executor";
import service from "../services/contour-converter";

registerExtraSeed();
const path = "/ai-fde/api/contour-converter/from-latitude-set-description/v2";
const call = async (latitudeSetDescription: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method: "POST" }), url, path, method: "POST", body: async () => ({ latitudeSetDescription, parameterInfoList: [] }) });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("converts real contour dataset and column projection into executable pipeline graphs", async () => {
	const initial = { type: "initial", identifier: "ri.foundry.main.dataset.orders:master" };
	const result = await call(initial);
	expect(result.type).toBe("success");
	expect(result.success.transforms[0].arguments.dataset.primitive.dataset.rid).toBe("ri.foundry.main.dataset.orders");
	const columns = result.success.columns.map((column: { name: string }) => column.name);
	expect(columns.length).toBeGreaterThan(1);
	const projection = await call({ type: "selectColumns", origin: initial, selectedColumns: [columns[0]] });
	expect(projection.success.columns.map((column: { name: string }) => column.name)).toEqual([columns[0]]);
	const graph = { transforms: projection.success.transforms, targets: [{ id: "converted", target: { type: "dataset", dataset: { datasetRid: "output" } }, source: { type: "transform", transform: { instantiatedTransformId: projection.success.headTransform.transformOutputParameter.id, outputParameterId: "dataset" } } }] };
	const translated = await translateGraph(graph);
	expect(translated).toHaveLength(1);
	const computed = await execute(translated[0].plan);
	expect(computed.columns.map((column) => column.name)).toEqual([columns[0]]);
	expect(computed.rows.length).toBeGreaterThan(0);
	expect((await call({ type: "initial", identifier: "missing" })).errors[0].type).toBe("invalidDatasetIdentifier");
	expect((await call({ type: "selectColumns", origin: initial, selectedColumns: ["missing"] })).errors[0].type).toBe("validation");
	expect((await call({ type: "fossantirPlan", plan: { root: { rid: "ri.foundry.main.dataset.orders", branch: "master" }, ops: [{ type: "filter" }] } })).errors[0].type).toBe("noConversionAvailable");
});
