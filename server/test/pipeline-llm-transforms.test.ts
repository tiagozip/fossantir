import { afterAll, beforeAll, expect, test } from "bun:test";
import { commitCsv } from "../lib/dataset-write";
import { catalog, loadProviders, removeProvider, saveProvider } from "../lib/llm-providers";
import { branches, resources } from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import build2 from "../services/build2";
import eddie from "../services/eddie";
import { startFakeProvider } from "./llm-fake-provider";

const suffix = crypto.randomUUID().slice(0, 8);
const stamp = new Date().toISOString();
const input = `ri.foundry.main.dataset.pbx-llm-input-${suffix}`;
const output = `ri.foundry.main.dataset.pbx-llm-output-${suffix}`;
const providerId = `pbx-llm-${suffix}`;
let modelApiName = "";
let fake: ReturnType<typeof startFakeProvider>;

beforeAll(async () => {
	await loadProviders();
	fake = startFakeProvider();
	await saveProvider({
		id: providerId,
		name: providerId,
		type: "anthropic",
		baseUrl: fake.url,
		apiKey: "test-key",
		keyHint: "test",
		models: ["fake-claude"],
		createdAt: stamp,
		updatedAt: stamp,
	});
	modelApiName = catalog().find((model) => model.provider.id === providerId)?.apiName ?? "";
	for (const rid of [input, output]) {
		resources.push({
			rid,
			name: rid.split(".").at(-1) as string,
			type: "dataset",
			parent: null,
			createdBy: "test",
			createdAt: stamp,
			updatedAt: stamp,
		});
		branches.push({
			id: "master",
			rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
			datasetRid: rid,
			parentBranchId: null,
			createdAt: stamp,
		});
	}
	commitCsv(
		input,
		"master",
		"SNAPSHOT",
		"ticket_id,note\n1,pump leak\n2,valve stuck\n3,pump leak\n",
		[
			{ name: "ticket_id", type: "INTEGER", nullable: false },
			{ name: "note", type: "STRING", nullable: false },
		],
	);
});

afterAll(async () => {
	await removeProvider(providerId);
	fake.stop();
});

const callEddie = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await eddie.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => payload,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

const literalString = (value: string) => ({
	type: "expression",
	expression: {
		type: "literal",
		literal: { type: "string", string: { value } },
	},
});

const columnPiece = (columnName: string) => ({
	type: "expression",
	expression: { type: "column", column: { columnName } },
});

test("builds a Pipeline Builder useLlm transform over dataset rows", async () => {
	const created = await callEddie("/pipelines-v2/create-with-initial-display", {
		createRequest: { name: `pbx-llm-${suffix}`, parentFolder: "project" },
	});
	await callEddie(
		`/pipelines-v2/${created.pipeline.rid}/sandboxes/${created.initialSandbox.id}/push`,
		{
			message: "add useLlm transform",
			snapshot: {
				transforms: [
					{
						id: "llm-node",
						transformId: "computeExpressionIfAbsent",
						transformVersion: { major: 1 },
						arguments: {
							dataset: {
								type: "primitive",
								primitive: { type: "dataset", dataset: { rid: input } },
							},
							disableStore: {
								type: "primitive",
								primitive: {
									type: "literal",
									literal: { type: "boolean", boolean: { value: true } },
								},
							},
							expression: {
								type: "primitive",
								primitive: {
									type: "columnExpression",
									columnExpression: {
										id: "alias-1",
										expressionId: "alias",
										expressionVersion: { major: 1 },
										arguments: {
											alias: {
												type: "primitive",
												primitive: {
													type: "literal",
													literal: { type: "string", string: { value: "summary" } },
												},
											},
											expression: {
												type: "primitive",
												primitive: {
													type: "columnExpression",
													columnExpression: {
														id: "llm-1",
														expressionId: "useLlm",
														expressionVersion: { major: 3 },
														arguments: {
															model: {
																type: "primitive",
																primitive: {
																	type: "model",
																	model: { modelId: modelApiName, modelVersion: { major: 1 } },
																},
															},
															systemPrompt: {
																type: "composite",
																composite: {
																	type: "list",
																	list: { elements: [literalString("Summarize briefly.")] },
																},
															},
															prompt: {
																type: "composite",
																composite: {
																	type: "list",
																	list: {
																		elements: [
																			literalString("Issue: "),
																			columnPiece("note"),
																		],
																	},
																},
															},
															outputType: {
																type: "primitive",
																primitive: {
																	type: "typeParam",
																	typeParam: { type: { type: "string", string: {} } },
																},
															},
															outputMode: {
																type: "primitive",
																primitive: { type: "enum", enum: { value: "simple" } },
															},
														},
													},
												},
											},
										},
									},
								},
							},
						},
					},
				],
				targets: [
					{
						id: "out",
						target: { type: "dataset", dataset: { datasetRid: output } },
						source: {
							type: "transform",
							transform: {
								instantiatedTransformId: "llm-node",
								outputParameterId: "output",
							},
						},
					},
				],
			},
		},
	);
	const buildUrl = new URL("http://localhost/build2/api/manager/submitBuild");
	const built = await build2.handle({
		url: buildUrl,
		path: buildUrl.pathname,
		method: "POST",
		req: new Request(buildUrl, { method: "POST" }),
		body: async () => ({ datasetRids: [output], force: true }),
	});
	expect(built?.status).toBe(200);
	const report = await built?.json();
	expect(report.builds[0].status, JSON.stringify(report.builds[0].jobs)).toBe("SUCCEEDED");
	expect(fake.seen.filter((call) => call.path === "/v1/messages")).toHaveLength(2);
	expect(fake.seen[0].body.system).toBe("Summarize briefly.");
	const rows = (await execute(scan(output), { maxRows: 0 })).rows;
	expect(rows).toEqual([
		[1, "pump leak", "Fake claude says: Issue: pump leak"],
		[2, "valve stuck", "Fake claude says: Issue: valve stuck"],
		[3, "pump leak", "Fake claude says: Issue: pump leak"],
	]);
});

test("fails the build when a Pipeline Builder useLlm model does not exist", async () => {
	const created = await callEddie("/pipelines-v2/create-with-initial-display", {
		createRequest: { name: `pbx-llm-missing-${suffix}`, parentFolder: "project" },
	});
	const broken = `ri.foundry.main.dataset.pbx-llm-broken-${suffix}`;
	resources.push({
		rid: broken,
		name: `pbx-llm-broken-${suffix}`,
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: stamp,
		updatedAt: stamp,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
		datasetRid: broken,
		parentBranchId: null,
		createdAt: stamp,
	});
	await callEddie(
		`/pipelines-v2/${created.pipeline.rid}/sandboxes/${created.initialSandbox.id}/push`,
		{
			message: "unknown model",
			snapshot: {
				transforms: [
					{
						id: "llm-node",
						transformId: "applyExpression",
						transformVersion: { major: 1 },
						arguments: {
							dataset: {
								type: "primitive",
								primitive: { type: "dataset", dataset: { rid: input } },
							},
							expression: {
								type: "primitive",
								primitive: {
									type: "columnExpression",
									columnExpression: {
										id: "alias-1",
										expressionId: "alias",
										expressionVersion: { major: 1 },
										arguments: {
											alias: {
												type: "primitive",
												primitive: {
													type: "literal",
													literal: { type: "string", string: { value: "summary" } },
												},
											},
											expression: {
												type: "primitive",
												primitive: {
													type: "columnExpression",
													columnExpression: {
														id: "llm-1",
														expressionId: "useLlm",
														expressionVersion: { major: 1 },
														arguments: {
															model: {
																type: "primitive",
																primitive: {
																	type: "model",
																	model: { modelId: "missing-model" },
																},
															},
															prompt: {
																type: "primitive",
																primitive: {
																	type: "columnExpression",
																	columnExpression: {
																		id: "fmt-1",
																		expressionId: "formatString",
																		expressionVersion: { major: 1 },
																		arguments: {
																			formatString: {
																				type: "primitive",
																				primitive: {
																					type: "literal",
																					literal: { type: "string", string: { value: "Note %s" } },
																				},
																			},
																			formatArguments: {
																				type: "composite",
																				composite: {
																					type: "list",
																					list: { elements: [columnPiece("note")] },
																				},
																			},
																		},
																	},
																},
															},
														},
													},
												},
											},
										},
									},
								},
							},
						},
					},
				],
				targets: [
					{
						id: "out",
						target: { type: "dataset", dataset: { datasetRid: broken } },
						source: {
							type: "transform",
							transform: {
								instantiatedTransformId: "llm-node",
								outputParameterId: "output",
							},
						},
					},
				],
			},
		},
	);
	const buildUrl = new URL("http://localhost/build2/api/manager/submitBuild");
	const built = await build2.handle({
		url: buildUrl,
		path: buildUrl.pathname,
		method: "POST",
		req: new Request(buildUrl, { method: "POST" }),
		body: async () => ({ datasetRids: [broken], force: true }),
	});
	const report = await built?.json();
	expect(report.builds[0].status).toBe("FAILED");
});
