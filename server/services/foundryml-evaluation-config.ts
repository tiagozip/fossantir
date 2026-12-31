import { authorize, READ, WRITE } from "../lib/access";
import { conflict, permissionDenied, invalidArgument, resourceNotFound } from "../lib/conjure";
import { ensureEvaluationPipeline, removeEvaluationPipelines, updateEvaluationPipelines } from "../lib/evaluation-pipelines";
import { persistentMap } from "../lib/persistent-state";
import { currentUser } from "../lib/current-user";
import { byRid, me, schemaOf } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Json = Record<string, unknown>;
type EvaluatorVersion = {
	version: number;
	archived: boolean;
	definition: unknown;
	createdAt: string;
	createdBy: string;
};
type Evaluator = {
	objectiveEvaluatorId: string;
	objectiveRid: string;
	archived: boolean;
	configured?: boolean;
	versions: EvaluatorVersion[];
};
type ObjectiveEvaluation = {
	configs: Array<{ versionId: number; config: unknown; createdAt: string; createdBy: string }>;
	data: Array<{ configLocator: string; config: unknown }>;
	pipelineConfiguration: unknown;
	sparkProfiles: unknown;
};

const prefix = "/foundry-ml/api/evaluations/v1/objective";
const { map: evaluators, save: saveEvaluators } = await persistentMap<string, Evaluator>(
	"foundryml-evaluation-config",
	"evaluators",
);
const { map: state, save: saveState } = await persistentMap<string, ObjectiveEvaluation>(
	"foundryml-evaluation-config",
	"state",
);

const noContent = () => new Response(null, { status: 204 });
const stateOf = (objectiveRid: string) => {
	const found = state.get(objectiveRid);
	if (found) return found;
	const created: ObjectiveEvaluation = {
		configs: [],
		data: [],
		pipelineConfiguration: null,
		sparkProfiles: null,
	};
	state.set(objectiveRid, created);
	return created;
};
const evaluatorsOf = (objectiveRid: string) =>
	[...evaluators.values()].filter((item) => item.objectiveRid === objectiveRid);
const evaluatorView = (evaluator: Evaluator, version: EvaluatorVersion) => ({
	objectiveRid: evaluator.objectiveRid,
	objectiveEvaluatorId: evaluator.objectiveEvaluatorId,
	objectiveEvaluatorVersion: version.version,
	archived: evaluator.archived || version.archived,
	definition: version.definition,
	created: { time: version.createdAt, userId: version.createdBy },
});
type PythonLocator = {
	module?: string;
	name?: string;
	repositoryRid?: string;
	condaPackageDependency?: { packageName?: string; version?: string };
	condaPackageDependencyRequest?: { condaPackageName?: string; version?: string };
};
type EvaluatorDefinition = {
	locator?: { type?: string; pythonLocator?: PythonLocator };
	params?: unknown[];
};
const resolvedEvaluator = (definition: EvaluatorDefinition) => {
	const python = definition.locator?.pythonLocator;
	if (!python) return { ...definition, params: definition.params ?? [] };
	const { condaPackageDependencyRequest: request, ...rest } = python;
	return {
		...definition,
		locator: {
			type: "pythonLocator",
			pythonLocator: {
				...rest,
				condaPackageDependency: python.condaPackageDependency ?? {
					packageName: request?.condaPackageName,
					version: request?.version,
				},
			},
		},
		params: definition.params ?? [],
	};
};
const versionedEvaluator = (evaluator: Evaluator, version: EvaluatorVersion) => ({
	locator: { id: evaluator.objectiveEvaluatorId, version: version.version },
	evaluatorMetadata: { archived: evaluator.archived },
	versionMetadata: {
		createdAt: version.createdAt,
		createdBy: version.createdBy,
		archived: version.archived,
	},
	evaluator: resolvedEvaluator(version.definition as EvaluatorDefinition),
});
const configView = ({ versionId, config, createdAt, createdBy }: ObjectiveEvaluation["configs"][number]) => {
	const { expectedCurrentConfigVersion: _, ...rest } = config as Json & { evaluators?: EvaluatorDefinition[] };
	return {
		displayMetadata: {},
		subsetSpecs: [],
		...rest,
		evaluators: (rest.evaluators ?? []).map(resolvedEvaluator),
		versionMetadata: { versionId, createdAt, createdBy },
	};
};
const evaluationDataView = ({ configLocator, config }: ObjectiveEvaluation["data"][number]) => ({
	evaluationDataConfigId: configLocator,
	...(config as Json),
});
const defaultPipelineConfiguration = {
	pipelineGenerationConfiguration: "INFERENCE_AND_METRICS",
	runOnSubmissionConfiguration: "DO_NOT_RUN_ON_SUBMISSION",
};
const newVersion = (version: number, definition: unknown): EvaluatorVersion => ({
	version,
	archived: false,
	definition,
	createdAt: new Date().toISOString(),
	createdBy: me.id,
});
const missing = (name: string, parameters: Json) =>
	resourceNotFound(`EvaluationConfiguration:${name}`, parameters);
export const canAccessObjectiveEvaluators = async (rid: string, operation = READ) => {
	const objective = byRid(rid);
	if (!objective) return currentUser().isAdmin;
	return objective.type === "modeling-objective" && (await authorize(rid, operation)).allowed;
};
export const latestActiveEvaluators = async () => {
	const visible = [];
	const access = new Map<string, boolean>();
	for (const evaluator of evaluators.values()) {
		const version = evaluator.versions.findLast((entry) => !entry.archived);
		if (evaluator.archived || evaluator.configured || !version) continue;
		if (!access.has(evaluator.objectiveRid)) access.set(evaluator.objectiveRid, await canAccessObjectiveEvaluators(evaluator.objectiveRid));
		if (access.get(evaluator.objectiveRid)) visible.push(evaluatorView(evaluator, version));
	}
	return visible;
};
export const evaluatorVersionOf = (objectiveRid: string, evaluatorId: string, versionId: number) => {
	const evaluator = evaluators.get(evaluatorId);
	if (evaluator?.objectiveRid !== objectiveRid) return undefined;
	return evaluator.versions.find((version) => version.version === versionId);
};
const addEvaluator = async (objectiveRid: string, definition: unknown, configured = false) => {
	const evaluator: Evaluator = {
		objectiveEvaluatorId: crypto.randomUUID(), objectiveRid, archived: false, configured,
		versions: [newVersion(1, definition)],
	};
	evaluators.set(evaluator.objectiveEvaluatorId, evaluator);
	await saveEvaluators();
	return evaluator;
};
export const registerEvaluator = async (objectiveRid: string, definition: unknown) => {
	const evaluator = await addEvaluator(objectiveRid, definition);
	return evaluatorView(evaluator, evaluator.versions[0]);
};
export const evaluationConfigOf = (objectiveRid: string, versionId: number) =>
	state.get(objectiveRid)?.configs.find((entry) => entry.versionId === versionId);
export const evaluationDataOf = (objectiveRid: string, id: string) =>
	state.get(objectiveRid)?.data.find((entry) => entry.configLocator === id);
type DatasetLocator = { datasetAndBranch?: { datasetRid: string; branchName?: string } };
type EvaluationTypespec = { actualFields?: Array<string | { name: string; type?: string }>; exampleEvaluationTypespec?: EvaluationTypespec };
const compatibility = (objective: ObjectiveEvaluation, input: DatasetLocator & { evaluationDataLocator?: DatasetLocator }) => {
	const locator = input.evaluationDataLocator ?? input;
	const dataset = locator.datasetAndBranch ?? input.datasetAndBranch;
	const schema = dataset && schemaOf(dataset.datasetRid, dataset.branchName ?? "master");
	const config = objective.configs.at(-1)?.config as { evaluationTypespec?: EvaluationTypespec } | undefined;
	const spec = config?.evaluationTypespec?.exampleEvaluationTypespec ?? config?.evaluationTypespec;
	const required = spec?.actualFields ?? [];
	const reasons: string[] = [];
	if (!schema) reasons.push("evaluation dataset schema not found");
	for (const field of required) {
		const name = typeof field === "string" ? field : field.name;
		const found = schema?.fields.find((item) => item.name === name);
		if (!found) reasons.push(`missing field: ${name}`);
		else if (typeof field !== "string" && field.type && found.type !== field.type) reasons.push(`incompatible type: ${name}`);
	}
	return { compatible: reasons.length === 0, reasons };
};

const handle = async ({ path, method, url, body }: Ctx) => {
	const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
	const [objectiveRid, section, a, b, c, d] = parts;
	if (!objectiveRid) return undefined;

	if (section === "evaluators") {
		if (!(await canAccessObjectiveEvaluators(objectiveRid, method === "GET" ? READ : WRITE))) return permissionDenied();
		if (!a && method === "POST") {
			const input = (await body()) as EvaluatorDefinition | undefined;
			const python = input?.locator?.pythonLocator;
			if (!input || !python?.module || !python.name) return invalidArgument();
			const created = await addEvaluator(objectiveRid, resolvedEvaluator(input), true);
			return json(versionedEvaluator(created, created.versions[0]));
		}
		if (!a && method === "GET") {
			const all = evaluatorsOf(objectiveRid).flatMap((item) =>
				item.versions.map((version) => versionedEvaluator(item, version)),
			);
			const start = Number(url.searchParams.get("pageToken")) || 0;
			const size = Math.min(Math.max(Number(url.searchParams.get("pageSize")) || 50, 1), 500);
			return json({
				objectiveEvaluators: all.slice(start, start + size),
				nextPageToken: start + size < all.length ? String(start + size) : null,
			});
		}
		const evaluator = evaluators.get(a);
		if (!evaluator || evaluator.objectiveRid !== objectiveRid)
			return missing("EvaluatorNotFound", { objectiveEvaluatorId: a });
		const archive = url.searchParams.get("archive") !== "false";
		if (method === "POST" && b === "versions") {
			const input = await body();
			const condaVersion = input?.evaluatorUpgrade?.python?.condaVersion;
			const previous = resolvedEvaluator(evaluator.versions[evaluator.versions.length - 1].definition as EvaluatorDefinition);
			const python = previous.locator?.pythonLocator;
			if (typeof condaVersion !== "string" || !python) return invalidArgument();
			const version = newVersion(evaluator.versions.length + 1, {
				...previous,
				locator: {
					type: "pythonLocator",
					pythonLocator: {
						...python,
						condaPackageDependency: { ...python.condaPackageDependency, version: condaVersion },
					},
				},
				params: input.params ?? previous.params,
			});
			evaluator.versions.push(version);
			await saveEvaluators();
			return json(versionedEvaluator(evaluator, version));
		}
		if (method === "PUT" && b === "archive") {
			evaluator.archived = archive;
			await saveEvaluators();
			return noContent();
		}
		const version = b === "versions" ? evaluator.versions.find((item) => item.version === Number(c)) : undefined;
		if (b === "versions" && c && !version) return missing("EvaluatorVersionNotFound", { version: c });
		if (method === "PUT" && version && d === "archive") {
			version.archived = archive;
			await saveEvaluators();
			return noContent();
		}
		if (method === "GET" && version && !d) return json(versionedEvaluator(evaluator, version));
		return undefined;
	}

	const objective = stateOf(objectiveRid);

	if (section === "configuration" && method === "POST") {
		const config = (await body()) ?? {};
		const expected = config.expectedCurrentConfigVersion;
		const currentVersion = objective.configs.at(-1)?.versionId;
		if (expected != null && Number(expected) !== currentVersion)
			return conflict("EvaluationConfiguration:ConfigVersionConflict", { expected, currentVersion });
		const entry = {
			versionId: objective.configs.length + 1,
			config,
			createdAt: new Date().toISOString(),
			createdBy: me.id,
		};
		objective.configs.push(entry);
		await saveState();
		return json(configView(entry));
	}
	if (section === "evaluation" && method === "GET") {
		if (a) {
			const found = objective.configs.find((item) => item.versionId === Number(a));
			return found ? json(configView(found)) : missing("ConfigVersionNotFound", { versionId: a });
		}
		const current = objective.configs.at(-1);
		return json(current ? configView(current) : null);
	}
	if (section === "evaluation" && a === "transformProfiles" && method === "PUT") {
		objective.sparkProfiles = (await body()) ?? null;
		await saveState();
		await updateEvaluationPipelines(objectiveRid, objective.sparkProfiles);
		return noContent();
	}
	if (section === "evaluation-data") {
		if (method === "GET" && !a) return json(objective.data.map(evaluationDataView));
		if (method === "POST" && a === "compatibility") return json(compatibility(objective, (await body()) ?? {}));
		if (method === "POST" && !a) {
			const entry = { configLocator: crypto.randomUUID(), config: (await body()) ?? {} };
			objective.data.push(entry);
			await saveState();
			return json(evaluationDataView(entry));
		}
		if (method === "DELETE" && a) {
			objective.data = objective.data.filter((item) => item.configLocator !== a);
			await saveState();
			await removeEvaluationPipelines(objectiveRid, a);
			return noContent();
		}
		return undefined;
	}
	if (section === "evaluationPipelineConfiguration") {
		if (method === "GET") return json(objective.pipelineConfiguration ?? defaultPipelineConfiguration);
		if (method === "PUT") {
			objective.pipelineConfiguration = (await body()) ?? null;
			await saveState();
			return noContent();
		}
	}
	if (section === "evaluation-pipelines" && method === "POST" && (a === "inference" || a === "metrics") && b === "batchGet") {
		const input = (await body()) ?? {};
		if (!Array.isArray(input.locators)) return invalidArgument();
		const pipelines = [];
		for (const locator of input.locators) {
			if (!locator || !evaluationDataOf(objectiveRid, locator.evaluationDataConfigId))
				return missing("EvaluationDataNotFound", { evaluationDataConfigId: locator?.evaluationDataConfigId });
			pipelines.push(await ensureEvaluationPipeline(objectiveRid, a, locator, objective.sparkProfiles));
		}
		return json({ pipelines });
	}
	if (section === "evaluationDataConfig" && method === "PUT" && b === "rerun") {
		if (!evaluationDataOf(objectiveRid, a)) return missing("EvaluationDataNotFound", { evaluationDataConfigId: a });
		await updateEvaluationPipelines(objectiveRid, objective.sparkProfiles, a);
		return noContent();
	}
	return undefined;
};

export default { name: "foundryml-evaluation-config", prefix, handle } satisfies Service;
