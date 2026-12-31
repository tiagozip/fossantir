import { catalog } from "../lib/llm-providers";

const stringType = {
	type: "explicit",
	explicit: { types: [{ physicalType: { type: "string", string: {} } }] },
};
const literalParameter = {
	type: "primitive",
	primitive: {
		type: "computableLiteral",
		computableLiteral: { requiredType: stringType, additionalConstraints: [] },
	},
};
const listOfLiterals = {
	type: "composite",
	composite: { type: "list", list: { subType: literalParameter.primitive } },
};
const stringOutput = {
	displayName: "Output",
	type: { type: "literal", literal: { type: stringType } },
};
const baseDefinition = {
	version: { major: 1 },
	displayNameAliases: [],
	capabilities: [],
	source: { type: "builtIn", builtIn: {} },
	typeVariables: [],
};

export const logicTransforms: Record<string, any>[] = [
	{
		...baseDefinition,
		id: "literalIdentity",
		displayName: "Use value",
		description: "Pass a literal value through unchanged.",
		categories: ["OTHER"],
		argumentOrder: ["literal"],
		arguments: {
			literal: {
				displayName: "Literal",
				description: "The value to pass through.",
				isOptional: false,
				parameterMetadata: [],
				type: literalParameter,
			},
		},
		outputs: { output: stringOutput },
	},
	{
		...baseDefinition,
		version: { major: 2 },
		id: "llmCompletionToLiteral",
		displayName: "Use LLM",
		description: "Send a prompt to a language model and return its text answer.",
		categories: ["OTHER"],
		argumentOrder: ["model", "prompts", "userQuery"],
		arguments: {
			model: {
				displayName: "Model",
				description: "The language model to call.",
				isOptional: false,
				parameterMetadata: [],
				type: {
					type: "primitive",
					primitive: {
						type: "model",
						model: { acceptedModelKinds: ["AIP_TOOLS_COMPATIBLE"] },
					},
				},
			},
			prompts: {
				displayName: "Prompts",
				description: "Prompt text joined in order.",
				isOptional: false,
				parameterMetadata: [],
				type: listOfLiterals,
			},
			userQuery: {
				displayName: "User query",
				description: "Text appended after the prompts.",
				isOptional: true,
				parameterMetadata: [],
				type: listOfLiterals,
			},
		},
		outputs: { output: stringOutput },
	},
	{
		...baseDefinition,
		id: "getLogicExecutionId",
		displayName: "Get execution ID",
		description: "Return the ID of the current Logic execution.",
		categories: ["OTHER"],
		argumentOrder: [],
		arguments: {},
		outputs: { output: stringOutput },
	},
	{
		id: "inlineStringFormat",
		version: { major: 1 },
		displayName: "Define variable",
		description: "Build text from literal values and function inputs.",
		displayNameAliases: [],
		categories: ["OTHER"],
		capabilities: [],
		source: { type: "builtIn", builtIn: {} },
		typeVariables: [],
		argumentOrder: ["content"],
		arguments: {
			content: {
				displayName: "Content",
				description: "Text and values to combine.",
				isOptional: false,
				parameterMetadata: [],
				type: {
					type: "composite",
					composite: {
						type: "list",
						list: { subType: literalParameter.primitive },
					},
				},
			},
		},
		outputs: {
			output: {
				displayName: "Output",
				type: { type: "literal", literal: { type: stringType } },
			},
		},
	},
];

const anyParameter = (displayName: string, isOptional = false) => ({
	displayName,
	description: displayName,
	isOptional,
	parameterMetadata: [],
	type: literalParameter,
});

const block = (
	id: string,
	displayName: string,
	description: string,
	parameters: [string, string, boolean?][],
	categories = ["OTHER"],
) => ({
	...baseDefinition,
	id,
	displayName,
	description,
	categories,
	argumentOrder: parameters.map(([name]) => name),
	arguments: Object.fromEntries(
		parameters.map(([name, label, optional]) => [
			name,
			anyParameter(label, optional ?? false),
		]),
	),
	outputs: { output: stringOutput },
});

export const logicBlockTransforms = [
	block("loadObjects", "Load objects", "Load objects of one type that match filters.", [
		["objectType", "Object type"],
		["filters", "Filters", true],
		["limit", "Limit", true],
	]),
	block("createObjectSet", "Object set", "Start an object set from an object type.", [
		["objectType", "Object type"],
	]),
	block("filterObjectSet", "Filter object set", "Keep objects that match every condition.", [
		["objectSet", "Object set"],
		["conditions", "Conditions"],
	]),
	block("objectSetToList", "Object set to list", "Load the objects of a set into a list.", [
		["objectSet", "Object set"],
		["limit", "Limit", true],
	]),
	block("objectSetSize", "Object set size", "Count the objects in a set.", [
		["objectSet", "Object set"],
	]),
	block("getOnlyObjectFromObjectSet", "Get only object", "Return the one object in a set.", [
		["objectSet", "Object set"],
	]),
	block("readObjectProperty", "Read property", "Read one property of an object.", [
		["object", "Object"],
		["property", "Property"],
	]),
	block("applyAction", "Apply action", "Apply an ontology action with the given parameters.", [
		["actionTypeRid", "Action type"],
		["parameters", "Parameters", true],
	]),
	block("executeFunction", "Execute function", "Run a published function and return its result.", [
		["functionRid", "Function"],
		["version", "Version", true],
		["parameters", "Parameters", true],
	]),
	block("formatTemplate", "Format text", "Fill a template with named values.", [
		["template", "Template"],
		["values", "Values", true],
	]),
	block("compareLiterals", "Compare values", "Compare two values and return true or false.", [
		["left", "Left"],
		["operator", "Operator"],
		["right", "Right", true],
	]),
	block("computableLiteralConditional", "Conditional value", "Return the value of the first true condition.", [
		["conditions", "Conditions"],
		["values", "Values"],
		["defaultValue", "Default value", true],
	]),
	block("conditionalBlock", "If else", "Run one of two blocks depending on a condition.", [
		["condition", "Condition"],
		["thenBlock", "Then"],
		["elseBlock", "Else", true],
	]),
	block("mapLiteralElements", "For each", "Run a block for every element of a list or object set.", [
		["elements", "Elements"],
		["lambdaFunction", "Block"],
	]),
];

logicTransforms.push(...logicBlockTransforms);

export const logicModelDefinitions = () =>
	catalog().map((model) => ({
		id: model.apiName,
		version: { major: 1 },
		displayName: model.displayName,
		kinds: ["CHAT", "AIP_TOOLS_COMPATIBLE"],
		capabilities: [{ type: "text", text: {} }],
		locator: { type: "lms", lms: { rid: model.rid, apiName: model.apiName } },
		source: { type: "builtIn", builtIn: {} },
	}));

export const logicSplashQuery = `
query SplashTableQuery($resourceTypes: [ResourceType!]!, $filterValue: String) {
 recents(filter: {resourceTypes: $resourceTypes}, limit: 30) {
  viewedAt
  recent { ...LogicResourceMetadata }
 }
 favorites(filter: {resourceTypes: $resourceTypes, types: [RESOURCE]}) { ...LogicResourceMetadata }
 searchResourcesV2(filter: {types: $resourceTypes, text: $filterValue, indexFields: [FILE]}, pageSize: 30) {
  results { resource { ...LogicResourceMetadata } }
 }
}
fragment LogicResourceMetadata on ResourceMetadata {
 _id rid alias name openUrl path favorited autosaved trashedStatus
 permissions { _id canOpenLink }
 type { iconName }
 created { user { ...LogicPrincipal } }
 modified { time user { ...LogicPrincipal } }
 ancestors { _id rid name openUrl permissions { _id canOpenLink } }
 statusInfo {
  __typename
  ... on DeprecatedResourceStatus {
   deprecateBy description
   alternativeResources { resource { _id rid alias name openUrl trashedStatus statusInfo { __typename } type { iconName } permissions { _id canOpenLink } } }
   contact { ...LogicPrincipal }
  }
 }
}
fragment LogicPrincipal on Principal {
 _id id
 ... on Group { name }
 ... on User { fullName username }
}
`;
