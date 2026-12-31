import { logicTransforms } from "./_logic-contracts";

type Json = Record<string, unknown>;

type Definition = {
	id: string;
	argumentOrder?: string[];
	arguments?: Record<string, { isOptional?: boolean }>;
	outputs?: Record<string, { type?: unknown }>;
};

type Instance = { id?: string; transformId?: string; arguments?: Json };

export type PipelineCheckRequest = {
	pipeline?: {
		transforms?: Instance[];
		targets?: Json[];
		groups?: { definition?: { id?: string } }[];
	};
};

const definitions = new Map<string, Definition>(
	(logicTransforms as Definition[]).map((definition) => [
		definition.id,
		definition,
	]),
);

const generic = (message: string) => ({ type: "generic", generic: { message } });

const references = (value: unknown, found: Json[] = []): Json[] => {
	if (Array.isArray(value)) {
		for (const item of value) references(item, found);
		return found;
	}
	if (!value || typeof value !== "object") return found;
	const node = value as Json;
	if (node.type === "transformOutput" && node.transformOutput)
		found.push(node.transformOutput as Json);
	for (const child of Object.values(node)) references(child, found);
	return found;
};

export const checkTransform = (
	transform: Instance,
	ids: Set<string>,
	groups: Set<string>,
) => {
	const transformId = String(transform.transformId ?? "");
	const definition = definitions.get(transformId);
	const grouped = groups.has(transformId);
	if (!definition && !grouped)
		return {
			type: "error",
			error: {
				errors: [
					{ type: "transformNotFound", transformNotFound: { transformId } },
				],
				children: {},
			},
		};
	const errors: unknown[] = [];
	const provided = transform.arguments ?? {};
	for (const [argumentId, argument] of Object.entries(
		definition?.arguments ?? {},
	))
		if (!argument.isOptional && provided[argumentId] == null)
			errors.push(
				generic(`Required argument "${argumentId}" is missing`),
			);
	for (const reference of references(provided)) {
		if (typeof reference.id === "string" && ids.has(reference.id)) continue;
		errors.push({
			type: "transformOutputDoesNotExist",
			transformOutputDoesNotExist: { transformOutput: reference },
		});
	}
	if (errors.length > 0)
		return { type: "error", error: { errors, children: {} } };
	const contracts: Json = {};
	for (const [outputId, output] of Object.entries(definition?.outputs ?? {}))
		contracts[outputId] = {
			structural: output.type,
			supportedReadModes: [],
		};
	return {
		type: "success",
		success: { contracts, warnings: [], children: {} },
	};
};

export const checkPipeline = (req: PipelineCheckRequest) => {
	const transforms = (req.pipeline?.transforms ?? []).filter(
		(transform): transform is Instance & { id: string } =>
			typeof transform?.id === "string",
	);
	const ids = new Set(transforms.map((transform) => transform.id));
	const groups = new Set(
		(req.pipeline?.groups ?? []).flatMap((group) =>
			group.definition?.id ? [group.definition.id] : [],
		),
	);
	const results = Object.fromEntries(
		transforms.map((transform) => [
			transform.id,
			checkTransform(transform, ids, groups),
		]),
	);
	const targets = Object.fromEntries(
		(req.pipeline?.targets ?? []).flatMap((target) =>
			typeof target?.id === "string"
				? [[target.id, { type: "success", success: { warnings: [] } }]]
				: [],
		),
	);
	const failed = Object.values(results).some((r) => r.type === "error");
	if (!failed)
		return {
			compactedTypes: {},
			result: {
				type: "success",
				success: {
					transforms: Object.fromEntries(
						Object.entries(results).map(([id, result]) => [
							id,
							(result as { success?: unknown }).success,
						]),
					),
					targets: Object.fromEntries(
						Object.entries(targets).map(([id, result]) => [id, result.success]),
					),
					warnings: [],
				},
			},
		};
	return {
		compactedTypes: {},
		result: {
			type: "error",
			error: {
				transforms: results,
				targets,
				argumentErrors: [],
				samplingStrategyErrors: {},
				globalWarnings: [],
			},
		},
	};
};
