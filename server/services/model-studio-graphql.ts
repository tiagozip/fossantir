import {
	experimentOfVersion,
	studioConfigOf,
	studioRebaseState,
	studioConfigsOf,
	studioRunsOf,
	customConfigSchemaString,
	studioTrainerOf,
} from "./models";
import { loggedExperiment } from "./models-experiments";

type Obj = Record<string, unknown>;
type Version = NonNullable<ReturnType<typeof studioConfigOf>>["versions"][number];

const cid = (value: string) =>
	Buffer.from(`fossantir:${value}`).toString("base64");

const isObj = (value: unknown): value is Obj =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const experimentStatus = (status: string) =>
	status === "SUCCEEDED"
		? "ModelExperimentStatus_Succeeded"
		: status === "FAILED"
			? "ModelExperimentStatus_Failed"
			: status === "CANCELLED"
				? "ModelExperimentStatus_Aborted"
				: "ModelExperimentStatus_Running";

const experimentParameter = (name: string, value: unknown) => ({
	__typename: "ModelExperimentParameter",
	name,
	value:
		typeof value === "boolean"
			? { __typename: "ModelExperimentParameterValue_Boolean", booleanValue: value }
			: typeof value === "number"
				? Number.isInteger(value)
					? { __typename: "ModelExperimentParameterValue_Long", longValue: String(value) }
					: { __typename: "ModelExperimentParameterValue_Double", doubleValue: value }
				: { __typename: "ModelExperimentParameterValue_String", stringValue: String(value) },
});

export const experimentNode = (modelVersionRid: string | null) => {
	const found = modelVersionRid ? experimentOfVersion(modelVersionRid) : undefined;
	const experiment = found?.experiment;
	const logged =
		typeof found?.run.experimentRid === "string"
			? loggedExperiment(found.run.experimentRid)
			: undefined;
	if (!experiment && logged)
		return {
			__typename: "ModelExperiment",
			rid: logged.rid,
			status: { __typename: experimentStatus(logged.status) },
			tags: logged.tags,
			parameters: Object.entries(logged.parameters).map(([name, value]) =>
				experimentParameter(name, value),
			),
			seriesMetadata: Object.keys(logged.series).map((name) => ({
				__typename: "ModelExperimentSeriesMetadata",
				name,
				type: "DOUBLE",
			})),
			artifacts: [],
			_id: cid(`ModelExperiment:${logged.rid}`),
		};
	if (!experiment) return null;
	const best = experiment.settings.find((item) => item.rank === 1);
	const parameters = [
		...Object.entries(best?.params ?? {}),
		["folds", experiment.params.folds],
		["seed", experiment.params.seed],
		["settings", experiment.settings.length],
	];
	return {
		__typename: "ModelExperiment",
		rid: experiment.rid,
		status: { __typename: experimentStatus(experiment.status) },
		tags: [experiment.trainerType, experiment.runner],
		parameters: parameters.map(([name, value]) => experimentParameter(String(name), value)),
		seriesMetadata: Object.keys(experiment.best?.metrics ?? {}).map((name) => ({
			__typename: "ModelExperimentSeriesMetadata",
			name,
			type: "DOUBLE",
		})),
		artifacts: [],
		_id: cid(`ModelExperiment:${experiment.rid}`),
	};
};

const textOf = (value: unknown) => (typeof value === "string" ? value : null);

const nodeOf = (input: Obj): Obj => {
	const dataset = input.dataset;
	if (isObj(dataset) && typeof dataset.rid === "string") {
		const mapping = isObj(dataset.columnMapping) ? dataset.columnMapping : {};
		const ignored = Array.isArray(dataset.ignoreColumns)
			? dataset.ignoreColumns
			: [];
		const selected = Array.isArray(dataset.selectColumns)
			? dataset.selectColumns
			: [];
		return {
			__typename: "ModelStudioWorkerConfigInput_Dataset",
			dataset: {
				__typename: "ModelStudioDatasetInput",
				rid: dataset.rid,
				metadata: { rid: dataset.rid },
				_id: cid(`ModelStudioDatasetInput:${dataset.rid}`),
			},
			columnMapping: Object.entries(mapping).flatMap(([typeSpecId, names]) =>
				(Array.isArray(names) ? names : []).map((columnName) => ({
					__typename: "ModelStudioColumnMapping",
					columnName,
					columnTypeSpecId: typeSpecId,
				})),
			),
			columnInclusion: selected.length
				? {
						__typename:
							"ModelStudioWorkerConfigInput_Dataset_ColumnInclusion_Select",
						selectColumns: selected,
					}
				: {
						__typename:
							"ModelStudioWorkerConfigInput_Dataset_ColumnInclusion_Ignore",
						ignoredColumns: ignored,
					},
			filterConjure: null,
		};
	}
	const group = input.groupOf;
	if (isObj(group))
		return {
			__typename: "ModelStudioWorkerConfigInput_GroupOf",
			inputs: mappingsOf(group),
		};
	const choice = input.oneOf;
	if (isObj(choice)) {
		const selectedAlias = textOf(choice.selectedAlias) ?? "";
		const options = isObj(choice.inputs) ? choice.inputs : choice;
		const selected = options[selectedAlias];
		return {
			__typename: "ModelStudioWorkerConfigInput_OneOf",
			selectedAlias,
			selectedInput: isObj(selected) ? nodeOf(selected) : null,
		};
	}
	return { __typename: "ModelStudioWorkerConfigInput" };
};

const mappingsOf = (inputs: unknown): Obj[] => {
	if (!isObj(inputs)) return [];
	const source = isObj(inputs.inputs) ? inputs.inputs : inputs;
	return Object.entries(source)
		.filter((entry): entry is [string, Obj] => isObj(entry[1]))
		.map(([alias, input]) => ({
			__typename: "ModelStudioWorkerConfigInputMapping",
			alias,
			input: nodeOf(input),
		}));
};

const outputsOf = (outputs: unknown): Obj[] => {
	if (!isObj(outputs)) return [];
	return Object.entries(outputs)
		.filter((entry): entry is [string, Obj] => isObj(entry[1]))
		.map(([alias, output]) => {
			const model = isObj(output.model) ? output.model : {};
			const rid = textOf(model.modelRid) ?? "";
			return {
				__typename: "ModelStudioWorkerConfigOutputMapping",
				alias,
				output: {
					__typename: "ModelStudioWorkerConfigOutput_Model",
					model: { __typename: "Model", rid, _id: cid(`Model:${rid}`) },
				},
			};
		});
};

const gpuOf = (value: unknown) => {
	if (isObj(value))
		return { __typename: "ModelStudioGpu", count: value.count, type: value.type };
	const count = Number(value);
	return Number.isFinite(count) && count > 0
		? { __typename: "ModelStudioGpu", count, type: "NVIDIA_T4" }
		: null;
};

const versionNode = (version: Version): Obj => {
	const trainerId = String(version.trainer.trainerId ?? "");
	const trainer = studioTrainerOf(trainerId);
	const worker = version.workerConfig;
	const resources = version.resources;
	return {
		__typename: "ModelStudioConfigVersionV2",
		rid: version.rid,
		version: version.version,
		name: textOf(worker.name) ?? "",
		changelog: version.changelog,
		modelStudio: {
			__typename: "ModelStudio",
			rid: version.modelStudioRid,
			_id: cid(`ModelStudio:${version.modelStudioRid}`),
		},
		modelStudioConfigBranch: branchNode(
			version.modelStudioRid,
			version.modelStudioConfigRid,
			version.branch,
		),
		workerConfig: {
			__typename: "ModelStudioWorkerConfig",
			name: textOf(worker.name) ?? "",
			customConfig: isObj(worker.customConfig) ? worker.customConfig : {},
			inputs: mappingsOf(worker.inputs),
			outputs: outputsOf(worker.outputs),
		},
		resources: {
			__typename: "ModelStudioResources",
			cpu: resources.cpu ?? null,
			memory: resources.memory ?? null,
			gpu: gpuOf(resources.gpu),
		},
		trainer: {
			__typename: "ModelStudioTrainerSpec",
			trainerId,
			type: trainer?.type ?? "LLM_FINETUNING",
			customConfigSchema: customConfigSchemaString(trainer?.customConfigSchema),
			inputs: [],
			_id: cid(`ModelStudioTrainerSpec:${trainerId}`),
		},
		_id: cid(`ModelStudioConfigVersionV2:${version.rid}`),
	};
};

const branchNode = (
	studioRid: string,
	configRid: string,
	branch: string | null,
	config = studioConfigOf(studioRid, configRid),
): Obj => ({
	__typename: "ModelStudioConfigBranch",
	modelStudioRid: studioRid,
	modelStudioConfigRid: configRid,
	branchKey: branch,
	globalBranch: branch
		? {
				__typename: "GlobalBranch",
				rid: branch,
				datasetBranchName: branch,
				_id: cid(`GlobalBranch:${branch}`),
			}
		: null,
	rebaseStatus: { __typename: "ModelStudioRebaseStatus", needsRebase: !!config && studioRebaseState(config, branch, null).needsRebase },
	_id: cid(`ModelStudioConfigBranch:${configRid}:${branch ?? "default"}`),
});

const configNode = (studioRid: string, configRid: string): Obj | undefined => {
	const config = studioConfigOf(studioRid, configRid);
	if (!config) return undefined;
	return {
		__typename: "ModelStudioConfigV2",
		rid: config.rid,
		name: config.name,
		modelStudioRid: studioRid,
		_id: cid(`ModelStudioConfigV2:${config.rid}`),
	};
};

const page = <T>(items: T[], token: unknown, size: unknown) => {
	const offset = Math.max(0, Number(token) || 0);
	const count = Math.max(1, Number(size) || 100);
	const values = items.slice(offset, offset + count);
	return {
		values,
		nextPageToken: offset + count < items.length ? String(offset + count) : null,
	};
};

const runNode = (
	run: ReturnType<typeof studioRunsOf>[number],
	job: (rid: string) => unknown,
): Obj => {
	const config = studioConfigOf(run.modelStudioRid, run.modelStudioConfigRid);
	const version = config?.versions.find(
		(item) => item.rid === run.modelStudioConfigVersionRid,
	);
	const modelRid = textOf(run.modelRid);
	const modelVersionRid = textOf(run.modelVersionRid);
	return {
		__typename: "ModelStudioRunV2",
		rid: run.rid,
		jobRid: run.jobRid,
		configVersionRunSequence: run.configVersionRunSequence,
		status: run.status,
		started: {
			__typename: "ModelStudioRunStarted",
			time: run.createdAt,
			user: { __typename: "User", id: run.createdBy, username: "admin" },
		},
		modelStudio: {
			__typename: "ModelStudio",
			rid: run.modelStudioRid,
			_id: cid(`ModelStudio:${run.modelStudioRid}`),
		},
		modelStudioConfigBranch: branchNode(
			run.modelStudioRid,
			run.modelStudioConfigRid,
			run.branch,
		),
		modelStudioConfigVersionV2: version ? versionNode(version) : null,
		job: job(String(run.jobRid)) ?? null,
		resolvedOutputs:
			modelRid && modelVersionRid
				? [
						{
							__typename: "ModelStudioResolvedOutput",
							output: {
								__typename: "ModelVersion",
								rid: modelVersionRid,
								model: {
									__typename: "Model",
									rid: modelRid,
									_id: cid(`Model:${modelRid}`),
								},
								experiment: experimentNode(modelVersionRid),
								branch: { __typename: "ModelBranch", name: "master" },
								_id: cid(`ModelVersion:${modelVersionRid}`),
							},
						},
					]
				: [],
		launchProvenance: null,
		_id: cid(`ModelStudioRunV2:${run.rid}`),
	};
};

export const modelStudioChild = (
	parent: Obj,
	name: string,
	args: Obj,
	job: (rid: string) => unknown,
): unknown => {
	const type = parent.__typename;
	if (type === "ModelStudio" && typeof parent.rid === "string") {
		if (name === "configsV2") {
			const found = page(
				studioConfigsOf(parent.rid),
				args.pageToken,
				args.pageSize,
			);
			return {
				__typename: "ModelStudioConfigPage",
				configs: found.values.flatMap(
					(item) => configNode(parent.rid as string, item.rid) ?? [],
				),
				nextPageToken: found.nextPageToken,
			};
		}
		if (name === "configV2" && typeof args.modelStudioConfigRid === "string")
			return configNode(parent.rid, args.modelStudioConfigRid) ?? null;
		return undefined;
	}
	if (
		type === "ModelStudioConfigV2" &&
		typeof parent.rid === "string" &&
		typeof parent.modelStudioRid === "string"
	) {
		if (name === "branch")
			return branchNode(
				parent.modelStudioRid,
				parent.rid,
				textOf(args.globalBranchRid),
			);
		if (name === "branches") {
			const config = studioConfigOf(parent.modelStudioRid, parent.rid);
			const keys = [
				...new Set(config?.versions.map((item) => item.branch).filter(Boolean)),
			] as string[];
			return keys.map((key) =>
				branchNode(parent.modelStudioRid as string, parent.rid as string, key),
			);
		}
		return undefined;
	}
	if (
		type === "ModelStudioConfigBranch" &&
		typeof parent.modelStudioRid === "string" &&
		typeof parent.modelStudioConfigRid === "string"
	) {
		const branch = textOf(parent.branchKey);
		if (name === "modelStudioConfigV2")
			return configNode(parent.modelStudioRid, parent.modelStudioConfigRid) ?? null;
		const config = studioConfigOf(
			parent.modelStudioRid,
			parent.modelStudioConfigRid,
		);
		if (name === "configVersions") {
			const versions = (config?.versions ?? [])
				.filter((item) => item.branch === branch)
				.reverse();
			const found = page(versions, args.pageToken, args.pageSize);
			return {
				__typename: "ModelStudioConfigVersionPage",
				configVersions: found.values.map(versionNode),
				nextPageToken: found.nextPageToken,
			};
		}
		if (name === "runs") {
			const found = page(
				studioRunsOf(parent.modelStudioConfigRid, branch),
				args.pageToken,
				args.pageSize,
			);
			return {
				__typename: "ModelStudioRunPage",
				runs: found.values.map((run) => runNode(run, job)),
				nextPageToken: found.nextPageToken,
			};
		}
		return undefined;
	}
	return undefined;
};
