import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { registerExtraSeed } from "../lib/seed-extra";
import metadata, { datasetMetadata } from "../services/dataset-metadata";

await migrate();
registerExtraSeed();

test("dataset metadata writes to postgres kv", async () => {
	const rid = "ri.foundry.main.dataset.orders";
	const url = new URL(
		`/foundry-metadata/api/metadata/v2/datasets/${rid}/namespace/default_metadata_namespace?replace=true`,
		"http://localhost",
	);
	const value = { topLevelLabels: [{ labelName: "persisted", labelValue: "yes" }] };
	const response = await metadata.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => value,
	});
	expect(response?.status).toBe(204);
	datasetMetadata.clear();
	const persisted = await kvGet<Record<string, Record<string, unknown>>>(
		"dataset-metadata",
		"state",
	);
	expect(persisted?.[rid]?.default_metadata_namespace).toEqual(value);
});
