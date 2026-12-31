import { beforeAll, expect, spyOn, test } from "bun:test";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import { dispatch, loadServices } from "../router";
import eddie from "../services/eddie";

const call = async (path: string, payload: unknown, method = "POST") => {
	const url = new URL(
		path.startsWith("/")
			? `/eddie/api${path}`
			: `/eddie/api/natural-language-converter/${path}`,
		"http://localhost",
	);
	const response = await eddie.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

beforeAll(async () => {
	await loadServices();
});

const callRouter = async (path: string, payload: unknown, method = "POST") => {
	const url = new URL(`/eddie/api${path}`, "http://localhost");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response?.status).toBe(200);
	return response?.json();
};

const pipeline = {
	transforms: [
		{
			id: "clean",
			name: "Clean Orders",
			transformId: "filter",
			arguments: { filterCondition: "valid" },
		},
		{ id: "join", name: "Join Customers", transformId: "join", arguments: {} },
	],
	targets: [],
};

test("POST /natural-language-converter/explain-v2 selects and explains graph nodes", async () => {
	expect(
		(
			await callRouter("/natural-language-converter/explain-v2", {
				nodeToExplain: { transform: { id: "clean" } },
				pipeline,
			})
		).explanation,
	).toBe("Clean Orders: apply filter with filterCondition.");
	expect(
		(
			await callRouter("/natural-language-converter/explain-v2", {
				nodeToExplain: { transform: { id: "join" } },
				pipeline,
			})
		).explanation,
	).toBe("Join Customers: apply join with no arguments.");
	expect(
		(await callRouter("/natural-language-converter/explain-v2", { limitResultLength: 2, pipeline })).explanation,
	).toBe("Clean Orders:");
});

test("PUT /natural-language-converter/enhance-error diagnoses schema and access failures", async () => {
	expect(
		(
			await callRouter(
				"/natural-language-converter/enhance-error",
				{ error: "Unresolved column customer" },
				"PUT",
			)
		).enhancedError,
	).toContain("input schema");
	expect(
		(await callRouter("/natural-language-converter/enhance-error", { error: "Permission denied" }, "PUT"))
			.enhancedError,
	).toContain("write access");
});

test("POST /natural-language-converter/get-suggestions computes metadata in request order", async () => {
	const result = await callRouter("/natural-language-converter/get-suggestions", {
		checkBuildableRequest: { pipeline },
		nodes: [
			{ type: "nodeTitleRequest", nodeTitleRequest: { transforms: ["clean"] } },
			{
				type: "nodeDescriptionRequest",
				nodeDescriptionRequest: { transforms: ["join"] },
			},
		],
	});
	expect(result.suggestions).toEqual([
		{ type: "nodeTitle", nodeTitle: { title: "Filter" } },
		{
			type: "nodeDescription",
			nodeDescription: { description: "Apply join using no arguments." },
		},
	]);
	const changed = await callRouter("/natural-language-converter/get-suggestions", {
		nodes: [{ nodeTitleRequest: { transforms: ["clean", "join"] } }],
		checkBuildableRequest: { pipeline },
	});
	expect(changed.suggestions[0].nodeTitle.title).toBe("Filter and Join");
	const single = await callRouter("/natural-language-converter/get-suggestions", {
		nodes: [{ nodeTitleRequest: { transforms: ["join"] } }],
		checkBuildableRequest: { pipeline },
	});
	expect(single.suggestions[0].nodeTitle.title).toBe("Join");
});

test("configured completions handle /natural-language-converter/generate-pipeline, /natural-language-converter/generate-pipeline-v2, /natural-language-converter/predict and /natural-language-converter/llm-data-generator", async () => {
	const timestamp = new Date().toISOString();
	const providerId = "ops107-converter";
	await saveProvider({
		id: providerId,
		name: "Converter test",
		type: "openai-compatible",
		baseUrl: "http://converter.invalid/v1",
		apiKey: null,
		keyHint: null,
		models: ["converter"],
		createdAt: timestamp,
		updatedAt: timestamp,
	});
	const requests: string[] = [];
	const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
		async (url, options) => {
			expect(String(url)).toBe("http://converter.invalid/v1/chat/completions");
			const prompt = JSON.parse(String(options?.body)).messages[0].content;
			requests.push(prompt);
			const request = JSON.parse(prompt.split("Request: ")[1]);
			const output =
				request.query === "invalid graph"
					? { pipeline: {} }
					: prompt.startsWith("Generate data")
						? {
								generatedData: request.columnsToGenerate.map(
									(column: { columnInfo: unknown }) => ({
										columnInfo: column.columnInfo,
										data: Array.from(
											{ length: request.nrRows },
											(_, index) =>
												`item-${request.inputData.values[index][0].toUpperCase()}`,
										),
									}),
								),
							}
						: prompt.startsWith("Predict")
							? {
									predictions: [
										{
											transformId: "filter",
											arguments: { dataset: request.pipeline.transforms[0].id },
											explanation: "Remove invalid orders",
										},
									],
								}
							: {
									pipeline: {
										...pipeline,
										transforms: [
											{
												id: "generated",
												transformId: request.query.includes("sort")
													? "sort"
													: "filter",
												arguments: { dataset: request.inputs[0] },
											},
										],
									},
									explanation: "Generated from query",
									messages: [],
								};
			return new Response(
				`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(output) }, index: 0 }] })}\n\ndata: [DONE]\n\n`,
				{ headers: { "content-type": "text/event-stream" } },
			);
		},
	);
	try {
		const first = await call("/natural-language-converter/generate-pipeline", {
			query: "filter invalid orders",
			inputs: ["orders"],
		});
		expect(first.pipeline.transforms[0].transformId).toBe("filter");
		expect(first.pipeline.transforms[0].arguments.dataset).toBe("orders");
		const second = await call(
			"/natural-language-converter/generate-pipeline-v2",
			{ query: "sort orders", inputs: ["orders-v2"] },
		);
		expect(second.pipeline.transforms[0].transformId).toBe("sort");
		expect(second.pipeline.transforms[0].arguments.dataset).toBe("orders-v2");
		const predicted = await call("/natural-language-converter/predict", {
			pipeline,
		});
		expect(predicted.predictions[0].arguments.dataset).toBe("clean");
		const data = await call("/natural-language-converter/llm-data-generator", {
			columnsToGenerate: [
				{
					columnInfo: { columnName: "label", columnType: { type: "string" } },
					prompt: [
						{ type: "text", text: "Prefix uppercased input with item-" },
					],
				},
			],
			inputData: {
				columnInfo: [{ columnName: "source" }],
				values: [["a"], ["b"]],
			},
			nrRows: 2,
		});
		expect(data.type).toBe("success");
		expect(data.success.generatedData[0].data).toEqual(["item-A", "item-B"]);
		expect(requests.length).toBe(4);
		expect(requests[0]).toContain("filter invalid orders");
		const invalid = await call("generate-pipeline-v2", {
			query: "invalid graph",
		});
		expect(invalid.type).toBe("error");
		expect(invalid.error.generic.message).toContain("pipeline graph");
		expect(
			(
				await call("/natural-language-converter/llm-data-generator", {
					nrRows: -1,
					columnsToGenerate: [],
				})
			).type,
		).toBe("error");
	} finally {
		fetchMock.mockRestore();
		await removeProvider(providerId);
	}
});
