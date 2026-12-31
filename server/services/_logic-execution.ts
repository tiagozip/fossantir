import { assertAccess, checkRequest, WRITE } from "../lib/access";
import { runToolLoop, type ToolDefinition, type ToolStep } from "../lib/agent-tools";
import { currentUser, userContext } from "../lib/current-user";
import { completionChunks } from "../lib/llm-completion";
import { type CatalogModel, findModel } from "../lib/llm-providers";
import type { Ctx, Service } from "../router";
import { addExecution } from "./_logic-execution-store";
import type { ServerWebSocket } from "bun";

export type Lambda = {
	argumentBindings?: Record<string, { userDefinedParameterId?: string }>;
	outputBindings?: {
		instantiatedTransformId: string;
		outputParameterId: string;
		lambdaOuterParameterId: string;
	}[];
	transforms?: Transform[];
};
export type ObjectFilter = {
	property: string;
	operator: string;
	value: unknown;
};
export type ObjectSetRef = {
	objectType: string;
	filters: ObjectFilter[];
	limit?: number;
};
export type Value = {
	type?: string;
	primitive?: Value;
	composite?: Value;
	computableLiteral?: Value;
	literal?: Value;
	string?: { value: string };
	number?: { value: number };
	boolean?: { value: boolean };
	json?: { value: unknown };
	struct?: { fields: Record<string, Value> };
	lambda?: Lambda;
	objectSet?: ObjectSetRef;
	list?: { elements: Value[] };
	reference?: { parameterId: string; path?: string[] };
	transformOutput?: { id: string; parameterId: string; path?: string[] };
	model?: { modelIdentifier: { languageModelRid?: string }; params?: any };
};
export type Transform = {
	id: string;
	transformId: string;
	arguments: Record<string, Value>;
};
export type Group = {
	definition: { id: string; [key: string]: unknown };
	innerTransforms?: Transform[];
	innerGroups?: unknown[];
	outputBindings?: {
		innerInstantiatedTransformId: string;
		innerOutputParameterId: string;
		outerParameterId: string;
	}[];
	scope?: any;
};
export type LogicFunction = {
	definition: { id: string; arguments?: Record<string, unknown> };
	implementation: {
		transforms: Transform[];
		groupedTransforms?: Group[];
		outputs: {
			type: string;
			single?: { instantiatedTransformId: string; outputParameterId: string };
		};
	};
};

export type LogicObject = {
	objectType: string;
	primaryKey: string;
	properties: Record<string, unknown>;
};
export type LogicHost = {
	findModel?: (apiName: string) => CatalogModel | undefined;
	complete: (
		model: CatalogModel,
		prompt: string,
	) => Promise<{ text: string; inputTokens: number; outputTokens: number }>;
	loadObjects: (query: Required<ObjectSetRef>) => Promise<LogicObject[]>;
	applyAction: (request: {
		actionTypeRid: string;
		parameters: Record<string, unknown>;
	}) => Promise<Record<string, unknown>>;
	executeFunction: (request: {
		functionRid: string;
		version?: string;
		parameters: Record<string, unknown>;
	}) => Promise<unknown>;
};
const logicTools = (host: LogicHost): ToolDefinition[] => [
	{
		name: "query_objects",
		description:
			"List ontology objects of one object type, optionally filtered by property with eq, gt, gte, lt or lte.",
		schema: {
			type: "object",
			properties: {
				objectType: { type: "string" },
				filters: { type: "array" },
				limit: { type: "number" },
			},
			required: ["objectType"],
		},
		run: async (input) => {
			if (!input.objectType) throw new Error("objectType is required");
			const objects = await host.loadObjects({
				objectType: String(input.objectType),
				filters: Array.isArray(input.filters) ? input.filters : [],
				limit: Math.min(Math.max(Number(input.limit) || 20, 1), 50),
			});
			return { objects };
		},
	},
	{
		name: "apply_action",
		description: "Apply an ontology action type with the given parameters.",
		schema: {
			type: "object",
			properties: {
				actionTypeRid: { type: "string" },
				parameters: { type: "object" },
			},
			required: ["actionTypeRid"],
		},
		run: async (input) => {
			if (!input.actionTypeRid) throw new Error("actionTypeRid is required");
			return host.applyAction({
				actionTypeRid: String(input.actionTypeRid),
				parameters: input.parameters ?? {},
			});
		},
	},
];

export type TraceEntry = {
	transformId: string;
	blockType: string;
	depth: number;
	parent?: string;
	iteration?: number;
	status: "success" | "failed" | "skipped";
	startedAt: string;
	durationMs: number;
	inputs: Record<string, unknown>;
	output?: unknown;
	error?: string;
	tokens?: { inputTokens: number; outputTokens: number };
	toolCalls?: ToolStep[];
};

const numberOf = (value: unknown) => {
	if (typeof value === "number") return value;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		return Number.isNaN(parsed) ? undefined : parsed;
	}
	return undefined;
};

const sameValue = (left: unknown, right: unknown) => {
	const a = numberOf(left);
	const b = numberOf(right);
	if (a !== undefined && b !== undefined) return a === b;
	return String(left ?? "") === String(right ?? "");
};

const ordered = (left: unknown, right: unknown) => {
	const a = numberOf(left);
	const b = numberOf(right);
	if (a !== undefined && b !== undefined) return a - b;
	return String(left ?? "").localeCompare(String(right ?? ""));
};

const isEmpty = (value: unknown) =>
	value === null || value === undefined || value === "";

export const compareValues = (
	left: unknown,
	operator: string,
	right: unknown,
) => {
	if (operator === "eq") return sameValue(left, right);
	if (operator === "neq") return !sameValue(left, right);
	if (operator === "gt") return ordered(left, right) > 0;
	if (operator === "gte") return ordered(left, right) >= 0;
	if (operator === "lt") return ordered(left, right) < 0;
	if (operator === "lte") return ordered(left, right) <= 0;
	if (operator === "isNull") return isEmpty(left);
	if (operator === "notNull") return !isEmpty(left);
	if (operator === "in")
		return Array.isArray(right) && right.some((item) => sameValue(left, item));
	if (operator === "contains") {
		if (Array.isArray(left)) return left.some((item) => sameValue(item, right));
		return String(left ?? "")
			.toLowerCase()
			.includes(String(right ?? "").toLowerCase());
	}
	if (operator === "startsWith")
		return String(left ?? "")
			.toLowerCase()
			.startsWith(String(right ?? "").toLowerCase());
	throw new Error(`Unknown operator ${operator}`);
};

export const matchesFilters = (object: LogicObject, filters: ObjectFilter[]) =>
	filters.every((filter) =>
		compareValues(
			object.properties[filter.property],
			filter.operator,
			filter.value,
		),
	);

const unwrap = (value: Value | undefined): Value | undefined => {
	if (value?.type === "primitive") return unwrap(value.primitive);
	if (value?.type === "computableLiteral")
		return unwrap(value.computableLiteral);
	if (value?.type === "literal") return unwrap(value.literal);
	return value;
};

const listOf = (elements: Value[]): Value => ({
	type: "composite",
	composite: { type: "list", list: { elements } },
});

export const toPlain = (input: Value | undefined): unknown => {
	const value = unwrap(input);
	if (!value?.type || value.type === "null") return null;
	if (value.type === "composite") {
		const composite = value.composite as Value;
		if (composite?.type === "list")
			return (composite.list?.elements ?? []).map(toPlain);
		if (composite?.type === "struct")
			return Object.fromEntries(
				Object.entries(composite.struct?.fields ?? {}).map(([key, field]) => [
					key,
					toPlain(field),
				]),
			);
		return null;
	}
	if (value.type === "objectSet") return { $objectSet: value.objectSet };
	const inner = (value as Record<string, any>)[value.type];
	if (
		inner &&
		typeof inner === "object" &&
		!Array.isArray(inner) &&
		"value" in inner
	)
		return inner.value;
	return inner ?? null;
};

export const fromPlain = (plain: unknown): Value => {
	if (plain === null || plain === undefined) return { type: "null" };
	if (typeof plain === "string")
		return { type: "string", string: { value: plain } };
	if (typeof plain === "number")
		return { type: "number", number: { value: plain } };
	if (typeof plain === "boolean")
		return { type: "boolean", boolean: { value: plain } };
	if (Array.isArray(plain)) return listOf(plain.map(fromPlain));
	if (typeof plain === "object" && "$objectSet" in plain)
		return { type: "objectSet", objectSet: (plain as any).$objectSet };
	return { type: "json", json: { value: plain } };
};

const textOf = (value: unknown) =>
	typeof value === "string" ? value : JSON.stringify(value ?? null);

const validateShape = (
	value: unknown,
	schema: any,
	path = "$",
): string | undefined => {
	const kind = typeof schema === "string" ? schema : schema?.type;
	if (
		kind === "string" ||
		kind === "number" ||
		kind === "integer" ||
		kind === "boolean"
	) {
		const expected = kind === "integer" ? "number" : kind;
		if (typeof value !== expected) return `${path} must be a ${kind}`;
		if (kind === "integer" && !Number.isInteger(value))
			return `${path} must be an integer`;
		if (Array.isArray(schema?.enum) && !schema.enum.includes(value))
			return `${path} must be one of ${schema.enum.join(", ")}`;
		return undefined;
	}
	if (kind === "array") {
		if (!Array.isArray(value)) return `${path} must be an array`;
		for (const [index, item] of value.entries()) {
			const problem = schema?.items
				? validateShape(item, schema.items, `${path}[${index}]`)
				: undefined;
			if (problem) return problem;
		}
		return undefined;
	}
	if (kind === "object") {
		if (!value || typeof value !== "object" || Array.isArray(value))
			return `${path} must be an object`;
		const record = value as Record<string, unknown>;
		const properties = schema?.properties ?? {};
		const required: string[] = schema?.required ?? Object.keys(properties);
		for (const key of required)
			if (!(key in record)) return `${path}.${key} is missing`;
		for (const [key, child] of Object.entries(properties)) {
			if (!(key in record)) continue;
			const problem = validateShape(record[key], child, `${path}.${key}`);
			if (problem) return problem;
		}
		return undefined;
	}
	return undefined;
};

const parseJson = (
	text: string,
): { ok: true; value: unknown } | { ok: false } => {
	const candidates = [text.trim()];
	const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
	if (fenced) candidates.push(fenced[1].trim());
	const open = text.search(/[[{]/);
	const close = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
	if (open >= 0 && close > open) candidates.push(text.slice(open, close + 1));
	for (const candidate of candidates) {
		try {
			return { ok: true, value: JSON.parse(candidate) };
		} catch {}
	}
	return { ok: false };
};

const callService = async (
	load: () => Promise<Service>,
	method: string,
	path: string,
	payload: unknown,
) => {
	const service = await load();
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	});
	const { refused } = await checkRequest(req, url, url.pathname);
	if (refused) return { status: refused.status, data: undefined as any };
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req,
		body: async () => payload,
	} satisfies Ctx);
	if (!response) return { status: 404, data: undefined as any };
	const text = await response.text();
	try {
		return {
			status: response.status,
			data: text ? JSON.parse(text) : undefined,
		};
	} catch {
		return { status: response.status, data: undefined as any };
	}
};

const propertyName = (rid: string) => rid.slice(rid.lastIndexOf(".") + 1);

const typedPlain = (value: { type?: string; [key: string]: unknown } | undefined) =>
	!value?.type || value.type === "null" ? null : value[value.type];

const objectCap = 10000;

export const defaultLogicHost: LogicHost = {
	async complete(model, prompt) {
		const request =
			model.provider.type === "anthropic"
				? {
						claudeChat: {
							maxTokens: 4096,
							messages: [
								{
									role: "USER",
									content: [{ type: "text", text: { text: prompt } }],
								},
							],
						},
					}
				: { gptChat: { messages: [{ role: "USER", content: prompt }] } };
		let text = "";
		let inputTokens = 0;
		let outputTokens = 0;
		for await (const chunk of completionChunks(model, request)) {
			const body = chunk as Record<string, any>;
			if (chunk.type === "contentBlockDelta" && body.contentBlockDelta?.textDelta)
				text += body.contentBlockDelta.textDelta.text;
			if (chunk.type === "chunkChoices")
				text += body.chunkChoices?.choices?.[0]?.message?.content ?? "";
			if (chunk.type === "tokenUsage") {
				inputTokens = Number(body.tokenUsage?.promptTokens ?? 0);
				outputTokens = Number(body.tokenUsage?.completionTokens ?? 0);
			}
			if (chunk.type === "completionUsage") {
				inputTokens = Number(body.completionUsage?.usage?.prompt_tokens ?? 0);
				outputTokens = Number(
					body.completionUsage?.usage?.completion_tokens ?? 0,
				);
			}
		}
		return { text, inputTokens, outputTokens };
	},
	async loadObjects(query) {
		const load = () => import("./object-set-service").then((m) => m.default);
		const objectSet = {
			type: "base",
			base: { objectTypeId: query.objectType },
		};
		const objects: LogicObject[] = [];
		let token: string | null = null;
		let first = true;
		while (first || token) {
			const response: { status: number; data: any } = await callService(
				load,
				"POST",
				`/object-set-service/api/objectSets/objects/all/${first ? "initial" : "next"}`,
				{ objectSet, pageSize: 1000, pageToken: token },
			);
			first = false;
			if (response.status >= 400)
				throw new Error(`object set query failed with ${response.status}`);
			for (const item of response.data?.results ?? []) {
				objects.push({
					objectType: item.objectTypeId ?? query.objectType,
					primaryKey: String(
						typedPlain(Object.values(item.primaryKey ?? {})[0] as any) ?? "",
					),
					properties: Object.fromEntries(
						Object.entries(item.properties ?? {}).map(([rid, value]) => [
							propertyName(rid),
							typedPlain(value as any),
						]),
					),
				});
			}
			token = response.data?.nextPageToken ?? null;
			if (objects.length >= objectCap) break;
		}
		return objects
			.filter((object) => matchesFilters(object, query.filters))
			.slice(0, query.limit);
	},
	async applyAction(request) {
		const typeId = /^ri\.actions\.main\.action-type\.(?:create|modify|delete)-(.+)$/.exec(
			request.actionTypeRid,
		)?.[1];
		if (typeId) await assertAccess(`ri.ontology.main.object-type.${typeId}`, WRITE);
		const load = () => import("./actions").then((m) => m.default);
		const response = await callService(
			load,
			"POST",
			"/actions/api/actionsV2",
			request,
		);
		if (response.status >= 400)
			throw new Error(
				String(
					response.data?.parameters?.message ??
						response.data?.errorName ??
						`action failed with ${response.status}`,
				),
			);
		return {
			actionRid:
				response.data?.outcome?.success?.actionRid ??
				response.data?.actionRid ??
				null,
		};
	},
	async executeFunction(request) {
		const registry = await import("./function-registry");
		const version =
			request.version ??
			registry.publishedFunction(request.functionRid)?.versions.at(-1)?.version;
		if (!version)
			throw new Error(`function ${request.functionRid} has no version`);
		const load = () => import("./function-executor").then((m) => m.default);
		const response = await callService(
			load,
			"POST",
			`/function-executor/api/functions/${encodeURIComponent(request.functionRid)}/versions/${encodeURIComponent(version)}/executeUntyped`,
			{ parameters: request.parameters },
		);
		const result = response.data?.executionResult;
		if (response.status >= 400 || result?.type !== "success")
			throw new Error(
				String(
					result?.failed?.runtimeError?.message ??
						result?.failed?.type ??
						`function failed with ${response.status}`,
				),
			);
		return result.success?.returnValue ?? null;
	},
};

const makeNotExecutable = (checkError: any) => ({
	type: "notExecutable",
	notExecutable: {
		checkError: {
			argumentErrors: [],
			globalWarnings: [],
			samplingStrategyErrors: {},
			pipelineSettings: {},
			targets: {},
			transforms: {},
			...checkError,
		},
	},
});

const sideEffecting = new Set([
	"llmCompletionToLiteral",
	"llmToLiteral",
	"applyAction",
	"executeFunction",
]);
const loopBlocks = new Set(["mapLiteralElements", "mapObjectElements"]);
const maxIterations = 10000;
const maxLambdaDepth = 16;
const defaultObjectLimit = 1000;

const errorMessage = (error: any): string =>
	error?.generic?.message ??
	error?.unsupportedArgumentsError?.reason ??
	(error?.type ? String(error.type) : "Block failed");

type BlockResult = { output?: Value; extra?: Record<string, Value> };

export const executeLogic = async (
	fn: LogicFunction,
	inputs: Record<string, Value>,
	telemetry?: { pushMessage: (msg: any) => void; executionId?: string },
	options: { host?: LogicHost } = {},
) => {
	if (!Array.isArray(fn?.implementation?.transforms))
		return makeNotExecutable({
			globalWarnings: [{ type: "generic", generic: { message: "Missing transforms" } }],
		});
	if (fn.implementation.transforms.length > 1000)
		return makeNotExecutable({
			globalWarnings: [{ type: "generic", generic: { message: "Too many transforms" } }],
		});
	const host = options.host ?? defaultLogicHost;
	const groups = new Map<string, Group>();
	const collectGroups = (list: Group[] | undefined, depth = 0) => {
		if (!Array.isArray(list) || depth > 16) return;
		for (const group of list) {
			if (!group?.definition?.id) continue;
			groups.set(group.definition.id, group);
			collectGroups(group.innerGroups as Group[] | undefined, depth + 1);
		}
	};
	collectGroups(fn.implementation.groupedTransforms);

	const argumentErrors: any[] = [];
	const transformErrors: Record<string, any> = {};
	const trace: TraceEntry[] = [];
	const usage = { inputTokens: 0, outputTokens: 0 };

	const addMissingInput = (parameterId: string) => {
		argumentErrors.push({
			type: "parameter",
			parameter: {
				parameterId,
				error: { type: "missingParameter", missingParameter: { parameterId } },
			},
		});
	};

	const addTransformError = (transformId: string, error: any) => {
		transformErrors[transformId] = {
			type: "error",
			error: { errors: [error], children: {}, lambdaParameterResults: {} },
		};
	};

	const errorCount = () =>
		argumentErrors.length + Object.keys(transformErrors).length;

	let values = new Map<string, Value>();
	let scope = inputs;
	let traceParent: string | undefined;
	let traceIteration: number | undefined;

	const resolve = (value: Value, transformId: string, depth = 0): Value | null => {
		if (depth > 64) {
			addTransformError(transformId, {
				type: "generic",
				generic: { message: "Argument nesting limit exceeded" },
			});
			return null;
		}
		if (!value) {
			addTransformError(transformId, {
				type: "generic",
				generic: { message: "Missing argument" },
			});
			return null;
		}
		const walk = (found: Value | null, path?: string[]) =>
			found && path?.length
				? fromPlain(
						path.reduce<any>((current, key) => current?.[key], toPlain(found)),
					)
				: found;
		if (value.type === "primitive" && value.primitive)
			return resolve(value.primitive, transformId, depth + 1);
		if (value.type === "computableLiteral" && value.computableLiteral)
			return resolve(value.computableLiteral, transformId, depth + 1);
		if (value.type === "literal" && value.literal) return value.literal;
		if (value.type === "reference" && value.reference) {
			const param = value.reference.parameterId;
			const input = scope[param];
			if (!input) {
				addMissingInput(param);
				return null;
			}
			return walk(resolve(input, transformId, depth + 1), value.reference.path);
		}
		if (value.type === "transformOutput" && value.transformOutput) {
			const output = values.get(
				`${value.transformOutput.id}:${value.transformOutput.parameterId}`,
			);
			if (!output) {
				addTransformError(transformId, {
					type: "transformOutputDoesNotExist",
					transformOutputDoesNotExist: { transformOutput: value.transformOutput },
				});
				return null;
			}
			return walk(output, value.transformOutput.path);
		}
		if (value.type === "string" && typeof value.string?.value === "string")
			return value;
		if (value.type === "model" && value.model) return value;
		if (value.type === "composite" && value.composite) return value;
		if (
			value.type === "number" ||
			value.type === "boolean" ||
			value.type === "json" ||
			value.type === "lambda" ||
			value.type === "objectSet" ||
			value.type === "null"
		)
			return value;
		addTransformError(transformId, {
			type: "generic",
			generic: { message: `Unsupported argument type: ${value.type}` },
		});
		return null;
	};

	const deep = (value: Value, transformId: string): unknown => {
		const resolved = resolve(value, transformId);
		if (!resolved) return undefined;
		const composite = resolved.type === "composite" ? resolved.composite : undefined;
		if (composite?.type === "list")
			return (composite.list?.elements ?? []).map((element) =>
				deep(element, transformId),
			);
		if (composite?.type === "struct")
			return Object.fromEntries(
				Object.entries(composite.struct?.fields ?? {}).map(([key, field]) => [
					key,
					deep(field, transformId),
				]),
			);
		return toPlain(resolved);
	};

	let hasErrors = false;

	const runLambda = async (
		lambda: Lambda,
		bound: Record<string, Value>,
		depth: number,
		parent: string,
		iteration?: number,
	) => {
		const outerScope = scope;
		const outerValues = values;
		const outerParent = traceParent;
		const outerIteration = traceIteration;
		const argumentScope: Record<string, Value> = {};
		for (const [name, binding] of Object.entries(lambda.argumentBindings ?? {}))
			if (bound[name])
				argumentScope[binding?.userDefinedParameterId ?? name] = bound[name];
		scope = { ...outerScope, ...argumentScope };
		values = new Map(outerValues);
		traceParent = parent;
		traceIteration = iteration;
		const outputs: Record<string, Value> = {};
		try {
			await runTransforms(lambda.transforms ?? [], depth + 1);
			for (const binding of lambda.outputBindings ?? []) {
				const found = values.get(
					`${binding.instantiatedTransformId}:${binding.outputParameterId}`,
				);
				if (found) outputs[binding.lambdaOuterParameterId] = found;
			}
		} finally {
			scope = outerScope;
			values = outerValues;
			traceParent = outerParent;
			traceIteration = outerIteration;
		}
		return outputs;
	};

	const lambdaArgument = (raw: Value | undefined, transformId: string) => {
		const resolved = raw ? resolve(raw, transformId) : null;
		const lambda = resolved?.type === "lambda" ? resolved.lambda : undefined;
		if (!lambda)
			throw new Error("Expected a lambda argument");
		return lambda;
	};

	const objectSetOf = async (
		raw: Value | undefined,
		transformId: string,
	): Promise<ObjectSetRef> => {
		const resolved = raw ? resolve(raw, transformId) : null;
		if (resolved?.type !== "objectSet" || !resolved.objectSet)
			throw new Error("Expected an object set");
		return resolved.objectSet;
	};

	const elementsOf = async (raw: Value | undefined, transformId: string) => {
		const resolved = raw ? resolve(raw, transformId) : null;
		if (resolved?.type === "objectSet" && resolved.objectSet)
			return host.loadObjects({
				limit: defaultObjectLimit,
				...resolved.objectSet,
			} as Required<ObjectSetRef>);
		if (!resolved) return [] as unknown[];
		const plain = deep(raw as Value, transformId);
		if (!Array.isArray(plain)) throw new Error("Expected a list of elements");
		return plain;
	};

	const toFilters = (raw: unknown): ObjectFilter[] => {
		if (raw === undefined || raw === null) return [];
		if (!Array.isArray(raw)) throw new Error("Filters must be a list");
		return raw.map((item: any) => {
			if (typeof item?.property !== "string" || typeof item?.operator !== "string")
				throw new Error("Each filter needs a property and an operator");
			return { property: item.property, operator: item.operator, value: item.value };
		});
	};

	const execute = async (
		transform: Transform,
		depth: number,
		entry: TraceEntry,
	): Promise<BlockResult> => {
		const tid = transform.id;
		const errorsBefore = errorCount();
		const arg = (name: string, optional = false) => {
			const raw = transform.arguments?.[name];
			if (raw === undefined && optional) return undefined;
			const plain = deep(raw, tid);
			entry.inputs[name] = plain;
			return plain;
		};
		const unresolved = () => errorCount() > errorsBefore;
		const kind = transform.transformId;

		if (kind === "inlineStringFormat") {
			const elements = transform.arguments.content?.composite?.list?.elements;
			if (!Array.isArray(elements)) {
				addTransformError(tid, {
					type: "unsupportedArgumentsError",
					unsupportedArgumentsError: { arguments: [], reason: "Content must be a list" },
				});
				return {};
			}
			let text = "";
			for (const element of elements) {
				const literal = resolve(element, tid);
				if (!literal) continue;
				if (literal.type !== "string") {
					addTransformError(tid, {
						type: "unsupportedArgumentsError",
						unsupportedArgumentsError: {
							arguments: [],
							reason: "Content must contain strings",
						},
					});
					continue;
				}
				text += literal.string?.value ?? "";
			}
			return { output: { type: "string", string: { value: text } } };
		}
		if (kind === "literalIdentity") {
			const literal = resolve(transform.arguments.literal, tid);
			return literal ? { output: literal } : {};
		}
		if (kind === "getLogicExecutionId")
			return {
				output: {
					type: "string",
					string: { value: telemetry?.executionId ?? crypto.randomUUID() },
				},
			};
		if (kind === "llmCompletionToLiteral" || kind === "llmToLiteral") {
			const modelArg = resolve(transform.arguments.model, tid);
			const modelRid = modelArg?.model?.modelIdentifier?.languageModelRid;
			if (!modelRid) {
				addTransformError(tid, {
					type: "invalidModelContract",
					invalidModelContract: { modelRid: "unknown" },
				});
				return {};
			}
			const apiName = modelRid.split(".").pop() as string;
			const model = (host.findModel ?? findModel)(apiName);
			if (!model) {
				addTransformError(tid, {
					type: "modelNotFound",
					modelNotFound: { modelId: apiName, modelVersion: "" },
				});
				return {};
			}
			const prompts = arg("prompts") as unknown[] | undefined;
			const userQuery = arg("userQuery", true) as unknown[] | undefined;
			const schema = arg("outputType", true);
			const allowCorrections = arg("allowCorrections", true) !== false;
			const toolNames = arg("tools", true) as string[] | undefined;
			if (unresolved()) return {};
			const text = [...(prompts ?? []), ...(userQuery ?? [])]
				.map(textOf)
				.join("\n");
			const tokens = { inputTokens: 0, outputTokens: 0 };
			entry.tokens = tokens;
			const ask = async (prompt: string) => {
				const reply = await host.complete(model, prompt);
				tokens.inputTokens += reply.inputTokens;
				tokens.outputTokens += reply.outputTokens;
				usage.inputTokens += reply.inputTokens;
				usage.outputTokens += reply.outputTokens;
				return reply.text;
			};
			if (Array.isArray(toolNames) && toolNames.length) {
				const registry = logicTools(host).filter((tool) =>
					toolNames.includes(tool.name),
				);
				const loop = await runToolLoop({
					model,
					system: "Use the tools when they help answer the request.",
					turns: [{ role: "user", text, calls: [], results: [] }],
					registry,
					maxIterations: 6,
				});
				entry.toolCalls = loop.steps;
				return { output: { type: "string", string: { value: loop.text } } };
			}
			if (schema === undefined || schema === null)
				return {
					output: { type: "string", string: { value: await ask(text) } },
				};
			const instruction = `${text}\n\nRespond with only JSON matching this schema:\n${JSON.stringify(schema)}`;
			const check = (reply: string) => {
				const parsed = parseJson(reply);
				if (!parsed.ok) return { problem: "the answer is not valid JSON" } as const;
				const problem = validateShape(parsed.value, schema);
				return problem
					? ({ problem } as const)
					: ({ value: parsed.value } as const);
			};
			const first = await ask(instruction);
			let result = check(first);
			if ("problem" in result && allowCorrections) {
				result = check(
					await ask(
						`${instruction}\n\nYour previous answer was rejected because ${result.problem}.\nPrevious answer: ${first}\nReply again with only valid JSON.`,
					),
				);
			}
			if ("problem" in result)
				throw new Error(`LLM output does not match the output type: ${result.problem}`);
			return { output: fromPlain(result.value) };
		}
		if (kind === "applyAction") {
			const actionTypeRid = arg("actionTypeRid");
			const parameters = arg("parameters", true) ?? {};
			if (unresolved()) return {};
			if (typeof actionTypeRid !== "string" || !actionTypeRid)
				throw new Error("actionTypeRid must be a string");
			if (typeof parameters !== "object" || Array.isArray(parameters))
				throw new Error("parameters must be a struct");
			const result = await host.applyAction({
				actionTypeRid,
				parameters: parameters as Record<string, unknown>,
			});
			return { output: fromPlain(result) };
		}
		if (kind === "executeFunction") {
			const functionRid = arg("functionRid");
			const version = arg("version", true);
			const parameters = arg("parameters", true) ?? {};
			if (unresolved()) return {};
			if (typeof functionRid !== "string" || !functionRid)
				throw new Error("functionRid must be a string");
			const result = await host.executeFunction({
				functionRid,
				version: typeof version === "string" ? version : undefined,
				parameters: parameters as Record<string, unknown>,
			});
			return { output: fromPlain(result) };
		}
		if (kind === "createObjectSet") {
			const objectType = arg("objectType");
			if (unresolved()) return {};
			if (typeof objectType !== "string" || !objectType)
				throw new Error("objectType must be a string");
			return {
				output: { type: "objectSet", objectSet: { objectType, filters: [] } },
			};
		}
		if (kind === "filterObjectSet") {
			const set = await objectSetOf(transform.arguments.objectSet, tid);
			entry.inputs.objectSet = set;
			const conditions = toFilters(arg("conditions"));
			if (unresolved()) return {};
			return {
				output: {
					type: "objectSet",
					objectSet: { ...set, filters: [...set.filters, ...conditions] },
				},
			};
		}
		if (kind === "loadObjects") {
			const objectType = arg("objectType");
			const filters = toFilters(arg("filters", true));
			const limit = arg("limit", true);
			if (unresolved()) return {};
			if (typeof objectType !== "string" || !objectType)
				throw new Error("objectType must be a string");
			const objects = await host.loadObjects({
				objectType,
				filters,
				limit: typeof limit === "number" ? limit : defaultObjectLimit,
			});
			return { output: fromPlain(objects) };
		}
		if (kind === "objectSetToList" || kind === "objectSetSize") {
			const set = await objectSetOf(transform.arguments.objectSet, tid);
			entry.inputs.objectSet = set;
			const limit = arg("limit", true);
			if (unresolved()) return {};
			const objects = await host.loadObjects({
				limit: typeof limit === "number" ? limit : defaultObjectLimit,
				...set,
			} as Required<ObjectSetRef>);
			return {
				output:
					kind === "objectSetSize" ? fromPlain(objects.length) : fromPlain(objects),
			};
		}
		if (kind === "getOnlyObjectFromObjectSet") {
			const set = await objectSetOf(transform.arguments.objectSet, tid);
			entry.inputs.objectSet = set;
			const objects = await host.loadObjects({
				limit: 2,
				...set,
			} as Required<ObjectSetRef>);
			if (objects.length !== 1)
				throw new Error(`Expected exactly one object, found ${objects.length}`);
			return { output: fromPlain(objects[0]) };
		}
		if (kind === "readObjectProperty") {
			const object = arg("object") as LogicObject | undefined;
			const property = arg("property");
			if (unresolved()) return {};
			if (typeof property !== "string" || !object?.properties)
				throw new Error("Expected an object and a property name");
			return { output: fromPlain(object.properties[property]) };
		}
		if (kind === "formatTemplate") {
			const template = arg("template");
			const bindings = (arg("values", true) ?? {}) as Record<string, unknown>;
			if (unresolved()) return {};
			if (typeof template !== "string") throw new Error("template must be a string");
			const text = template.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (_, key: string) =>
				textOf(
					key
						.split(".")
						.reduce<any>((current, part) => current?.[part], bindings) ?? "",
				),
			);
			return { output: fromPlain(text) };
		}
		if (kind === "compareLiterals") {
			const left = arg("left");
			const operator = arg("operator");
			const right = arg("right", true);
			if (unresolved()) return {};
			if (typeof operator !== "string") throw new Error("operator must be a string");
			return { output: fromPlain(compareValues(left, operator, right)) };
		}
		if (kind === "computableLiteralConditional") {
			const conditions = arg("conditions") as unknown[] | undefined;
			const candidates = arg("values") as unknown[] | undefined;
			const fallback = arg("defaultValue", true);
			if (unresolved()) return {};
			if (!Array.isArray(conditions) || !Array.isArray(candidates))
				throw new Error("conditions and values must be lists");
			const index = conditions.findIndex(
				(condition) => condition === true || condition === "true",
			);
			if (index >= 0) return { output: fromPlain(candidates[index]) };
			if (fallback === undefined)
				throw new Error("No condition matched and there is no default value");
			return { output: fromPlain(fallback) };
		}
		if (kind === "conditionalBlock") {
			const condition = arg("condition");
			if (unresolved()) return {};
			const branch = lambdaArgument(
				transform.arguments[condition === true || condition === "true" ? "thenBlock" : "elseBlock"],
				tid,
			);
			const outputs = await runLambda(branch, {}, depth, tid);
			if (errorCount() > errorsBefore) throw new Error("The selected branch failed");
			return {
				output: outputs.lambdaOutput ?? Object.values(outputs)[0],
				extra: outputs,
			};
		}
		if (loopBlocks.has(kind)) {
			const lambda = lambdaArgument(transform.arguments.lambdaFunction, tid);
			const elements = await elementsOf(
				transform.arguments.elements ?? transform.arguments.objectSet,
				tid,
			);
			entry.inputs.elements = elements;
			if (unresolved()) return {};
			if (elements.length > maxIterations)
				throw new Error("Too many elements to iterate");
			const results: Value[] = [];
			for (const [index, element] of elements.entries()) {
				const outputs = await runLambda(
					lambda,
					{ element: fromPlain(element), index: fromPlain(index) },
					depth,
					tid,
					index,
				);
				if (errorCount() > errorsBefore)
					throw new Error(`Iteration ${index} failed`);
				const produced = outputs.lambdaOutput ?? Object.values(outputs)[0];
				if (produced) results.push(produced);
			}
			return { output: listOf(results) };
		}
		if (groups.has(kind)) {
			const group = groups.get(kind) as Group;
			if (depth >= 16) {
				addTransformError(tid, {
					type: "generic",
					generic: { message: "Grouped transforms are nested too deeply" },
				});
				return {};
			}
			const outer = scope;
			const inner: Record<string, Value> = {};
			for (const [parameterId, argument] of Object.entries(
				transform.arguments ?? {},
			)) {
				const resolved = resolve(argument, tid);
				if (resolved) inner[parameterId] = resolved;
			}
			const extra: Record<string, Value> = {};
			if (errorCount() > 0) return {};
			const outerParent = traceParent;
			scope = inner;
			traceParent = tid;
			await runTransforms(group.innerTransforms ?? [], depth + 1);
			scope = outer;
			traceParent = outerParent;
			if (errorCount() > 0) return {};
			for (const binding of group.outputBindings ?? []) {
				const bound = values.get(
					`${binding.innerInstantiatedTransformId}:${binding.innerOutputParameterId}`,
				);
				if (!bound) {
					addTransformError(tid, {
						type: "transformOutputDoesNotExist",
						transformOutputDoesNotExist: {
							transformOutput: {
								id: binding.innerInstantiatedTransformId,
								parameterId: binding.innerOutputParameterId,
							},
						},
					});
					continue;
				}
				extra[binding.outerParameterId] = bound;
			}
			return { extra };
		}
		addTransformError(tid, {
			type: "transformNotFound",
			transformNotFound: { transformId: transform.transformId },
		});
		return {};
	};

	const runTransform = async (transform: Transform, depth: number) => {
		telemetry?.pushMessage({
			type: "enterTransform",
			enterTransform: { transform: transform.id },
		});
		const startedAt = new Date();
		const clock = performance.now();
		const entry: TraceEntry = {
			transformId: transform.id,
			blockType: transform.transformId,
			depth,
			...(traceParent ? { parent: traceParent } : {}),
			...(traceIteration === undefined ? {} : { iteration: traceIteration }),
			status: "success",
			startedAt: startedAt.toISOString(),
			durationMs: 0,
			inputs: {},
		};
		trace.push(entry);

		const errorsBefore = errorCount();
		let result: BlockResult = {};
		if (hasErrors && (sideEffecting.has(transform.transformId) || loopBlocks.has(transform.transformId))) {
			entry.status = "skipped";
		} else {
			try {
				result = await execute(transform, depth, entry);
			} catch (error) {
				addTransformError(transform.id, {
					type: "generic",
					generic: {
						message: error instanceof Error ? error.message : String(error),
					},
				});
			}
		}

		if (errorCount() > 0) hasErrors = true;
		const output = result.output;
		const extra = result.extra ?? {};
		if (!hasErrors) {
			if (output) values.set(`${transform.id}:output`, output);
			for (const [parameterId, value] of Object.entries(extra))
				values.set(`${transform.id}:${parameterId}`, value);
		}
		if (transformErrors[transform.id]) {
			entry.status = "failed";
			entry.error = errorMessage(
				transformErrors[transform.id].error.errors[0],
			);
		}
		if (entry.status === "success" && errorCount() > errorsBefore) {
			entry.status = "failed";
			entry.error = "A required input is missing";
		}
		if (entry.status === "success" && output) entry.output = toPlain(output);
		entry.durationMs = Math.round((performance.now() - clock) * 100) / 100;

		telemetry?.pushMessage({
			type: "exitTransform",
			exitTransform: {
				transform: transform.id,
				output:
					hasErrors || (!output && Object.keys(extra).length === 0)
						? {}
						: Object.fromEntries(
								Object.entries({
									...(output ? { output } : {}),
									...extra,
								}).map(([id, value]) => [id, { type: "literal", literal: value }]),
							),
			},
		});
	};

	const runTransforms = async (transforms: Transform[], depth: number) => {
		for (const transform of transforms) await runTransform(transform, depth);
	};

	const finish = <T extends object>(result: T) => ({ ...result, trace, usage });

	await runTransforms(fn.implementation.transforms, 0);

	if (hasErrors)
		return finish(
			makeNotExecutable({ argumentErrors, transforms: transformErrors }),
		);

	const output = fn.implementation.outputs.single;
	if (fn.implementation.outputs.type !== "single" || !output)
		return finish(
			makeNotExecutable({
				globalWarnings: [{ type: "generic", generic: { message: "Select one output block" } }],
			}),
		);
	const literal = values.get(
		`${output.instantiatedTransformId}:${output.outputParameterId}`,
	);
	if (!literal)
		return finish(
			makeNotExecutable({
				globalWarnings: [{ type: "generic", generic: { message: "Unknown output block" } }],
			}),
		);
	return finish({
		type: "success",
		success: {
			returnValue: { type: "literal", literal },
			debugValues: {},
			debugValuesV2: [],
			transforms: Object.fromEntries(
				Array.from(values.keys()).map((key) => {
					const [transformId, paramId] = key.split(":");
					return [
						transformId,
						{
							type: "success",
							success: {
								contracts: {
									[paramId]: {
										structural: {
											type: "literal",
											literal: { type: values.get(key)?.type },
										},
									},
								},
							},
						},
					];
				}),
			),
		},
	});
};

export const logicSocketData = (user = currentUser()) => ({
	async message(ws: ServerWebSocket<unknown>, message: string | Buffer) {
		try {
			const request = JSON.parse(message.toString()) as {
				type: string;
				execute: { function: LogicFunction; arguments: Record<string, Value>; scope: string };
			};
			if (request.type !== "execute")
				throw new Error("Expected execute message");
			
			const startTimestamp = new Date().toISOString();
			const executionId = crypto.randomUUID();
			
			const telemetryMessages: any[] = [{
				type: "tracingStarted",
				tracingStarted: {},
			}, {
				type: "executionStarted",
				executionStarted: { arguments: request.execute.arguments },
			}];
			const telemetry = {
				executionId,
				pushMessage: (msg: any) => {
					telemetryMessages.push(msg);
					ws.send(JSON.stringify({ type: "debug", debug: { content: msg, timestamp: new Date().toISOString() } }));
				}
			};
			
			ws.send(JSON.stringify({ type: "tracingStarted", tracingStarted: {} }));

			const result = await userContext.run(user, () =>
				executeLogic(request.execute.function, request.execute.arguments, telemetry),
			);
			
			telemetryMessages.push({
				type: "executionResult",
				executionResult: result.type === "success" ? {
					type: "success",
					success: result.success,
				} : {
					type: result.type,
					[result.type]: result[result.type as keyof typeof result],
				}
			});
			
			ws.send(JSON.stringify({ type: "response", response: { result } }));

			addExecution({
				executionId,
				logicRid: request.execute.scope,
				functionId: request.execute.function.definition.id,
				versionId: "draft",
				userId: user.id,
				callerRid: request.execute.scope,
				executionStartTimestamp: startTimestamp,
				executionEndTimestamp: new Date().toISOString(),
				arguments: request.execute.arguments,
				debugMessages: telemetryMessages.map(msg => ({
					content: msg,
					timestamp: new Date().toISOString(),
				})),
			});
		} catch (error) {
			ws.close(
				1008,
				error instanceof Error
					? error.message.slice(0, 120)
					: "Invalid execution request",
			);
		}
	},
});
