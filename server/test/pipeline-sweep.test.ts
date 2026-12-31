import { expect, test } from "bun:test";
import contour from "../services/contour";
import eddie from "../services/eddie";
import graphql from "../services/graphql-gateway";
import soho from "../services/soho-service";
import type { Service } from "../router";

const request = async (service: Service, path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost:5345");
	const method = payload === undefined ? "GET" : "POST";
	const req = new Request(url, { method });
	const response = await service.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled request: ${path}`);
	return response;
};

const dataset = "ri.foundry.main.dataset.flights";

test("dataset preview returns typed rows and the stored schema", async () => {
	const response = await request(
		contour,
		`/contour/api/dataset-preview/v2/${dataset}/branches/master/async`,
	);
	const result = await response.json();
	expect(result.type).toBe("success");
	expect(
		result.success.foundryFields.map((field: { name: string }) => field.name),
	).toEqual(["flight_id", "origin", "dest", "delay_min", "date"]);
	expect(result.success.rows).toHaveLength(3);
	expect(typeof result.success.rows[0][0]).toBe("number");
	expect(result.success.isTruncated).toBe(false);
});

test("dataset preview rejects an unknown transaction and branch", async () => {
	for (const suffix of [
		"master/async?endTransactionRid=missing",
		"missing/async",
	]) {
		const response = await request(
			contour,
			`/contour/api/dataset-preview/v2/${dataset}/branches/${suffix}`,
		);
		expect(response.status).toBe(404);
	}
});

test("dataset queries expand permissions and return the stored branch", async () => {
	const response = await request(graphql, "/graphql-gateway/api/bulk", {
		requests: [
			{ name: "CheckIfUserCanRunSqlQuery", variables: { rid: dataset } },
			{ name: "BranchSelectorMenuQuery", variables: { resourceRid: dataset } },
		],
	});
	const results = (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
	expect(
		results[0].data.resourceMetadata.resource.permissionsV2.canRunSqlQuery,
	).toBe(true);
	expect(
		results[1].data.resourceMetadata.branches[0].maybeDatasetIdAsName,
	).toBe("master");
});

test("builder advertises the logic transform catalog without claiming an executable backend", async () => {
	const response = await request(eddie, "/eddie/api/transformations/all");
	const result = await response.json();
	expect(Object.keys(result.backendInformation)).toEqual(["Spark"]);
	for (const [name, capability] of Object.entries(
		result.backendInformation.Spark,
	)) {
		if (Array.isArray(capability)) expect(capability).toEqual([]);
		else if (typeof capability === "boolean")
			expect(capability).toBe(name === "supportsFallbackBranches");
		else expect(capability).toEqual({});
	}
	expect(
		result.allTransformDefinitions.map((item: { id: string }) => item.id),
	).toContain("literalIdentity");
	expect(result.allExpressionDefinitions).toEqual([]);
	const validation = await request(
		eddie,
		"/eddie/api/instantiated-transforms/check-buildable-compacted",
		{
			pipeline: {
				transforms: [
					{
						id: "t1",
						transformId: "literalIdentity",
						arguments: {
							literal: {
								type: "primitive",
								primitive: { type: "computableLiteral" },
							},
						},
					},
				],
				targets: [{ id: "target-1", datasetRid: dataset, input: "t1" }],
			},
		},
	);
	expect(validation.status).toBe(200);
	const checked = await validation.json();
	expect(checked.result.type).toBe("success");
	expect(Object.keys(checked.result.success.transforms)).toEqual(["t1"]);
	expect(Object.keys(checked.result.success.targets)).toEqual(["target-1"]);
});

test("pipeline all-information and metadata include the saved graph and typed settings", async () => {
	const create = await request(eddie, "/eddie/api/pipelines-v2/create-with-initial-display", {
		name: "sweep pipeline",
	});
	const created = await create.json();
	const rid = created.pipeline.rid as string;
	const sandboxId = created.initialSandbox.id as string;
	const push = await request(
		eddie,
		`/eddie/api/pipelines-v2/${rid}/sandboxes/${sandboxId}/push`,
		{
			snapshot: {
				transforms: [
					{
						id: "late",
						type: "filter",
						input: "ri.foundry.main.dataset.flights",
						column: "delay_min",
						op: "gte",
						value: "10",
					},
				],
				targets: [{ datasetRid: dataset, input: "late" }],
				groups: [],
				groupedExpressions: [],
				outputs: [],
				arguments: {},
				skippedTransforms: [],
				persistedTransforms: [],
				targetSettings: { jobGroupings: [] },
			},
			display: {
				transforms: [{ id: "late" }],
				targets: [{ datasetRid: dataset }],
				groups: [],
				datasets: [],
				sources: [],
				clusters: [],
				colorPalettes: [],
				colorDisplayNodes: [],
				displayFolders: [],
				mediaSets: [],
				charts: [],
				textNodes: [],
			},
			unitTests: [],
			evalSuites: [],
			message: "save 1",
		},
	);
	expect(push.status).toBe(200);
	const info = await request(eddie, `/eddie/api/pipelines-v2/${rid}/all-information`);
	const result = await info.json();
	expect(result.snapshot.transforms).toHaveLength(1);
	expect(result.snapshot.transforms[0].id).toBe("late");
	expect(result.display.transforms).toEqual([{ id: "late" }]);
	expect(result.settings).toEqual({
		version: "0",
		settings: { protectionsForPublishedSandboxes: { allowDirectPush: true } },
	});
	const settings = await request(eddie, `/eddie/api/pipelines-v2/${rid}/settings`);
	expect(await settings.json()).toEqual({
		settings: { protectionsForPublishedSandboxes: { allowDirectPush: true } },
	});
	const downstream = await request(eddie, `/eddie/api/pipelines-v2/${rid}/downstream`);
	expect(await downstream.json()).toEqual({ downstreamPipelines: [] });
	const schedules = await request(eddie, `/eddie/api/pipelines-v2/${rid}/schedules`);
	expect(await schedules.json()).toEqual({ schedules: {} });
	const enrollment = await request(
		eddie,
		`/eddie/api/pipelines-v2/get/${rid}/enrollment-settings`,
	);
	expect(await enrollment.json()).toEqual({
		currentVersion: "0",
		newSettings: { pipelineSettings: { protectionsForPublishedSandboxes: { allowDirectPush: true } } },
		newFeatureFlags: { featureFlags: [] },
	});
	const flags = await request(
		eddie,
		`/eddie/api/pipelines-v2/get/${rid}/enrollment-feature-flags`,
	);
	expect(await flags.json()).toEqual({ featureFlags: [] });
});

test("dataset projection lookup returns the client list envelope", async () => {
	const response = await request(
		soho,
		`/soho-service/api/noho/${dataset}/projections3`,
	);
	expect(await response.json()).toEqual({ projections: [] });
});
