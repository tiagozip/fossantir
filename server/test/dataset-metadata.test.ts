import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import type { Service } from "../router";
import metadata from "../services/dataset-metadata";
import graphql from "../services/graphql-gateway";

registerExtraSeed();

test("saved metadata is readable by the dataset GraphQL query", async () => {
	const rid = "ri.foundry.main.dataset.orders";
	const invoke = async (service: Service, path: string, body: unknown) => {
		const url = new URL(path, "http://localhost");
		return service.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method: "POST",
			body: async () => body,
		});
	};
	const value = {
		topLevelLabels: [
			{ labelName: "review_note", labelValue: "saved", labelOrder: 0 },
		],
		sections: [],
	};
	const response = await invoke(
		metadata,
		`/foundry-metadata/api/metadata/v2/datasets/${rid}/namespace/default_metadata_namespace?replace=true`,
		value,
	);
	expect(response?.status).toBe(204);
	const loaded = await invoke(graphql, "/graphql-gateway/api/bulk", {
		requests: [{ name: "MetadataCardQuery", variables: { rid } }],
	});
	const text = await loaded?.text();
	const data = JSON.parse(text?.split("\n")[0].slice(5) ?? "{}").data;
	expect(
		data.resourceMetadata.resource.datasetMetadata.default_metadata_namespace,
	).toEqual(value);
	const invalid = await invoke(
		metadata,
		`/foundry-metadata/api/metadata/v2/datasets/${rid}/namespace/default_metadata_namespace`,
		[],
	);
	expect(invalid?.status).toBe(400);
});
