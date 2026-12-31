import { answerText } from "../lib/llm-completion";
import { catalog, loadProviders } from "../lib/llm-providers";

type Transform = {
	id?: string;
	transformId?: string;
	arguments?: Record<string, unknown>;
};
type Pipeline = { transforms?: Transform[]; targets?: unknown[] };
type ColumnInfo = { columnName?: string; columnType?: unknown };
type Column = { columnInfo?: ColumnInfo; data?: unknown[] };
type Node = {
	nodeDescriptionRequest?: { transforms?: string[] };
	nodeTitleRequest?: { transforms?: string[] };
};
type Body = {
	modelRid?: string;
	model?: string;
	error?: unknown;
	errorMessage?: unknown;
	message?: unknown;
	query?: unknown;
	pipeline?: Pipeline;
	checkBuildableRequest?: { pipeline?: Pipeline };
	nodes?: Node[];
	columnsToGenerate?: Column[];
	nrRows?: unknown;
};
type Generated = {
	pipeline?: Pipeline;
	generatedData?: Column[];
	predictions?: unknown[];
};
const failure = (message: string) => ({
	type: "error",
	error: { type: "generic", generic: { message } },
});
const success = (value: unknown) => ({ type: "success", success: value });
const textOf = (value: unknown): string =>
	typeof value === "string" ? value : JSON.stringify(value ?? {});

const generate = async (
	instruction: string,
	request: Body,
): Promise<Generated> => {
	await loadProviders();
	const models = catalog().filter((model) => model.provider.type !== "echo");
	const requested = request.modelRid ?? request.model;
	const model = requested
		? models.find(
				(entry) => entry.rid === requested || entry.apiName === requested,
			)
		: models[0];
	if (!model)
		throw new Error(
			requested
				? "Requested language model is unavailable"
				: "Configure a language model provider to generate content",
		);
	const text = await answerText(
		model,
		`${instruction}\nReturn JSON only, without markdown.\nRequest: ${JSON.stringify(request)}`,
	);
	const result = JSON.parse(
		text.replace(/^\s*```(?:json)?\s*/, "").replace(/\s*```\s*$/, ""),
	);
	if (!result || typeof result !== "object" || Array.isArray(result))
		throw new Error("Model did not return a JSON object");
	return result;
};

export const naturalLanguageGeneration = async (
	operation: string,
	method: string,
	request: Body,
) => {
	if (method !== (operation === "enhance-error" ? "PUT" : "POST"))
		return undefined;
	if (operation === "enhance-error") {
		const error = textOf(
			request.error ?? request.errorMessage ?? request.message,
		);
		const advice = /column|field|unresolved/i.test(error)
			? "Check the referenced column names against the input schema."
			: /cast|type|parse/i.test(error)
				? "Check input types and handle invalid values before converting them."
				: /permission|denied/i.test(error)
					? "Check read access to the input datasets and write access to the output."
					: /cycle|circular/i.test(error)
						? "Remove the circular dependency from the pipeline graph."
						: "Inspect the failing transform and its input data.";
		return { enhancedError: `${error}\n${advice}` };
	}
	if (operation === "get-suggestions") {
		const pipeline =
			request.checkBuildableRequest?.pipeline ?? request.pipeline ?? {};
		const nodes = Array.isArray(pipeline.transforms) ? pipeline.transforms : [];
		const requests = Array.isArray(request.nodes) ? request.nodes : [];
		return {
			suggestions: requests.map((node) => {
				const description = node?.nodeDescriptionRequest;
				const selection = description ?? node?.nodeTitleRequest;
				const ids = Array.isArray(selection?.transforms)
					? selection.transforms
					: [];
				const selected = nodes.filter(
					(transform) => transform?.id && ids.includes(transform.id),
				);
				const kinds = selected.map((transform) =>
					String(transform.transformId ?? "transform").replace(/^.*\./, ""),
				);
				if (description)
					return {
						type: "nodeDescription",
						nodeDescription: {
							description: selected
								.map(
									(transform) =>
										`Apply ${transform.transformId} using ${Object.keys(transform.arguments ?? {}).join(", ") || "no arguments"}.`,
								)
								.join(" "),
						},
					};
				return {
					type: "nodeTitle",
					nodeTitle: {
						title: kinds
							.map((kind) => kind.charAt(0).toUpperCase() + kind.slice(1))
							.join(" and "),
					},
				};
			}),
		};
	}
	if (operation === "llm-data-generator") {
		const columns = request.columnsToGenerate ?? [];
		const rows = Number(request.nrRows);
		if (
			!Number.isInteger(rows) ||
			rows < 0 ||
			rows > 1000 ||
			!Array.isArray(columns)
		)
			return failure(
				"nrRows must be an integer from 0 to 1000 and columnsToGenerate must be a list",
			);
		if (columns.some((column) => !column?.columnInfo?.columnName))
			return failure("Every generated column needs columnInfo.columnName");
		try {
			const result = await generate(
				"Generate data for each columnsToGenerate entry using its prompt and example and inputData. Return {generatedData:[{columnInfo:{columnName,columnType},data:[values]}]}. Each data array must have nrRows entries.",
				request,
			);
			const generated = result.generatedData;
			if (!Array.isArray(generated) || generated.length !== columns.length)
				throw new Error("Model returned the wrong number of columns");
			const generatedData = columns.map((column) => {
				const entry = generated.find(
					(entry) =>
						entry?.columnInfo?.columnName === column.columnInfo?.columnName,
				);
				if (!entry || !Array.isArray(entry.data) || entry.data.length !== rows)
					throw new Error("Model returned invalid generated data");
				return { columnInfo: column.columnInfo, data: entry.data };
			});
			return success({ generatedData });
		} catch (error) {
			return failure((error as Error).message);
		}
	}
	if (
		operation === "generate-pipeline" ||
		operation === "generate-pipeline-v2" ||
		operation === "predict"
	) {
		if (!request.query && !request.pipeline && !request.checkBuildableRequest) {
			if (operation === "predict") return { predictions: [] };
			return {
				pipeline: {
					transforms: [],
					targets: [],
					groups: [],
					groupedExpressions: [],
					outputs: [],
					arguments: {},
				},
				messages: [],
				explanation: "Supply a query and input graph to generate transforms.",
			};
		}
		try {
			const instruction =
				operation === "predict"
					? "Predict useful next transforms from the supplied pipeline and query. Return {predictions:[{transformId,arguments,explanation}]} using Pipeline Builder transform definitions."
					: "Generate a Pipeline Builder graph from the query, inputs and checkBuildableRequest. Return {pipeline:{transforms,targets,groups,groupedExpressions,outputs,arguments},explanation,messages:[]}. Preserve input references and use Pipeline Builder transform definitions and argument unions.";
			const result = await generate(instruction, request);
			if (operation === "predict") {
				if (!Array.isArray(result.predictions))
					throw new Error("Model did not return transform predictions");
				return result;
			}
			if (
				!Array.isArray(result.pipeline?.transforms) ||
				!Array.isArray(result.pipeline?.targets)
			)
				throw new Error("Model did not return a pipeline graph");
			return result;
		} catch (error) {
			return failure((error as Error).message);
		}
	}
	return undefined;
};
