import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import ontology from "../services/ontology-metadata";

registerExtraSeed();

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost/ontology-metadata/api${path}`);
	const response = await ontology.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => body,
	});
	if (!response) throw new Error(`No response for ${path}`);
	return response.json();
};

test("type-rid datasource lookups return the dataset behind each object type", async () => {
	const result = await call("/ontology/ontology/load/datasources", {
		objectTypes: { "ri.ontology.main.object-type.orders": null },
		datasourceTypes: ["DATASET"],
		manyToManyLinkTypes: {},
	});
	const [datasource] =
		result.objectTypes["ri.ontology.main.object-type.orders"];
	expect(datasource.rid).toBe("ri.ontology.main.datasource.orders");
	expect(datasource.datasource.dataset.datasetRid).toBe(
		"ri.foundry.main.dataset.orders",
	);
});

test("type-id bulk loads keep the same datasource entries", async () => {
	const result = await call("/ontology/ontology/bulkLoadEntities", {
		objectTypes: [
			{ identifier: { objectTypeId: "orders", type: "objectTypeId" } },
		],
		linkTypes: [],
		datasourceTypes: ["DATASET"],
	});
	expect(
		result.objectTypes[0].datasources[0].datasource.dataset.datasetRid,
	).toBe("ri.foundry.main.dataset.orders");
});
