import { loadProviders } from "../lib/llm-providers";
import { json, type Service } from "../router";
import { logicModelDefinitions, logicTransforms } from "./_logic-contracts";
import { publishedFunction } from "./function-registry";

const prefix = "/ai-fde/api/agent/transformations";
const createAgent = {
	id: "createAgent",
	version: { major: 1 },
	displayName: "Create Agent",
	argumentOrder: ["model", "systemPrompt", "tools"],
	arguments: {
		model: { displayName: "Model", isOptional: false },
		systemPrompt: { displayName: "System prompt", isOptional: true },
		tools: { displayName: "Tools", isOptional: true },
	},
	outputs: { output: { displayName: "Agent" } },
	source: { type: "builtIn", builtIn: {} },
};

type ExternalIdentifier = {
	transformId?: string;
	version?: string;
	function?: { functionRid?: string; version?: string };
	action?: { actionTypeRid?: string };
};

const identifierRid = (identifier: ExternalIdentifier) =>
	identifier.transformId ?? identifier.function?.functionRid ?? identifier.action?.actionTypeRid;

export default {
	name: "agent-builder-transforms",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (method === "PUT" && rest === "/all") {
			await loadProviders();
			return json({
				allExpressionDefinitions: [],
				allLlmToolSpecDefinitions: [],
				allLogicalTypeDefinitions: [],
				allModelDefinitions: logicModelDefinitions(),
				allTransformDefinitions: [...logicTransforms, createAgent],
		});
		}
		if (method === "POST" && rest === "/external-transforms") {
			const request = await body();
			const identifiers = request?.externalTransformIdentifiers;
			if (!Array.isArray(identifiers))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message: "externalTransformIdentifiers must be an array" } }, 400);
			return json({
				loadedExternalTransforms: identifiers.map((identifier: ExternalIdentifier) => {
				const rid = identifierRid(identifier ?? {});
				const fn = typeof rid === "string" ? publishedFunction(rid) : undefined;
				const builtIn = logicTransforms.find((definition) => definition.id === rid);
				const version = identifier?.function?.version ?? identifier?.version ?? fn?.versions[0]?.version;
				const spec = fn?.versions.find((entry) => entry.version === version);
				const transform = builtIn ?? (fn && spec && {
					id: fn.rid,
					displayName: fn.displayName,
					version: { major: 1 },
					arguments: Object.fromEntries(spec.inputs.map((input) => [input.name, { displayName: input.name, isOptional: !input.required }])),
					outputs: { output: { displayName: "Output" } },
					source: { type: "external", external: {} },
				});
				return {
					identifier: { transformId: rid, ...identifier, ...(version ? { version } : {}) },
					result: transform
						? { type: "transformResult", transformResult: { transform } }
						: { type: "errorDetails", errorDetails: { errors: [{ type: "generic", generic: { message: `Transform ${rid ?? "unknown"} is not registered` } }] } },
				};
				}),
			});
		}
	},
} satisfies Service;
