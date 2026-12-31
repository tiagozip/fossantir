import { kvGet, kvSet } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { registerSourceFunction } from "./function-registry";
import { files, txnsOf } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/foundry-ml/api/model";

const sections = ["inputDatasets", "metricSets", "submissions", "modelViewId", "metadata", "customMetadata", "stages", "execution-plan"];
const stageSections = ["featureImportances", "hyperparameters", "executionParameters", "trainingData", "serializationFiles"];
const missing = (rid: string) => resourceNotFound("ModelDataset:TransactionNotFound", { modelTransactionRid: rid });
const object = (value: unknown): Record<string, any> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : value == null ? [] : [value];
const datasetRef = (value: unknown) => typeof value === "string" ? { datasetRid: value } : value;
const stageView = (stage: Record<string, any>) => ({
	...stage,
	uuid: stage.uuid ?? stage.stageUuid,
	name: stage.name ?? stage.uuid ?? stage.stageUuid,
	type: {
		algorithm: stage.algorithm ?? null,
		implementation: {},
		...(typeof stage.type === "string" ? { type: stage.type } : { type: "UNKNOWN", ...stage.type }),
	},
	supportedMetadata: {
		...Object.fromEntries(["featureImportances", "hyperparameters", "executionParameters", "trainingData"].map((key) => [key, stage[key] != null])),
		...stage.supportedMetadata,
	},
});
const metadataFor = async (datasetRid: string, transactionRid: string) => {
	const stored = await kvGet<Record<string, unknown>>("foundryml-model-dataset-metadata", `${datasetRid}/${transactionRid}`);
	if (stored) return object(stored);
	const file = files.find((item) => item.datasetRid === datasetRid && item.transactionRid === transactionRid && item.path === "model_metadata.json");
	if (!file?.content) return {};
	try { return object(JSON.parse(file.content)); } catch { return {}; }
};

const handle = async ({ path, method, body }: Ctx) => {
	const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);

	if (parts[0] === "function" || (parts[0] === "update" && parts[1] === "function")) {
		if (method !== "PUT") return undefined;
		const input = object(await body());
		const result = registerSourceFunction({
			functionRid: parts[0] === "update" ? input.functionRid : undefined,
			displayName: String(input.displayName ?? input.name ?? "Model function"),
			apiName: input.apiName,
			source: String(input.source ?? input.code ?? "export default function predict(input) { return input; }"),
			language: input.language,
			inputs: input.inputs,
			output: input.output,
		});
		if ("error" in result) return resourceNotFound("ModelDataset:FunctionNotFound", { functionRid: input.functionRid ?? "" });
		return json({ functionRid: result.functionRid, version: result.functionVersion });
	}
	if (parts[0] !== "dataset" || !parts[1]) return undefined;
	const datasetRid = parts[1];

	if (parts[2] === "replacement" && parts.length === 3) {
		if (method === "GET") {
			const replacement = await kvGet<string>("foundryml-model-dataset-replacements", datasetRid);
			return json({ modelAssetRid: replacement ?? null });
		}
		if (method === "POST") {
			const modelAssetRid = await body();
			if (typeof modelAssetRid !== "string" || !modelAssetRid.trim())
				return invalidArgument(undefined, { modelAssetRid: "Must be a nonempty RID" });
			await kvSet("foundryml-model-dataset-replacements", datasetRid, modelAssetRid);
			return json({ modelAssetRid });
		}
		return undefined;
	}

	if (method !== "GET" || parts[2] !== "transaction" || !parts[3] || parts[4] !== "v1") return undefined;
	const section = parts[5];
	if (!(sections.includes(section) && parts.length === 6) && !(section === "stages" && parts.length === 8 && stageSections.includes(parts[7]))) return undefined;
	const transactionRid = parts[3];
	if (!txnsOf(datasetRid).some((transaction) => transaction.rid === transactionRid)) return missing(transactionRid);
	const metadata = await metadataFor(datasetRid, transactionRid);
	const stages = Array.isArray(metadata.stages) ? metadata.stages : [];
	if (parts.length === 8) {
		const stage = stages.find((entry) => entry.uuid === parts[6] || entry.stageUuid === parts[6]);
		if (!stage) return resourceNotFound("ModelDataset:StageNotFound", { stageUuid: parts[6] });
		if (parts[7] === "serializationFiles") return json((stage.serializationFiles ?? files.filter((file) => file.datasetRid === datasetRid && file.transactionRid === transactionRid && file.path.startsWith(`stages/${parts[6]}/`)).map((file) => file.path)).map((file: unknown) => typeof file === "string" ? { file: { file, transactionRid } } : file));
		if (parts[7] === "trainingData") return json(list(stage.trainingData).map((item) => object(item).dataset ? item : { dataset: datasetRef(item) }));
		return json(stage[parts[7]] ?? ({ featureImportances: [], hyperparameters: {}, executionParameters: {} } as Record<string, unknown>)[parts[7]]);
	}
	if (section === "stages") return json(stages.map(stageView));
	if (section === "execution-plan") return json(metadata.executionPlan ?? { steps: stages.map((stage) => ({ stageUuid: stage.uuid ?? stage.stageUuid })) });
	if (section === "metadata") return json({ inputChannels: [], outputChannels: [], ...object(metadata.metadata ?? metadata) });
	if (section === "inputDatasets") return json(list(metadata.inputDatasets ?? metadata.inputDatasetRid).map(datasetRef));
	if (section === "submissions") return json(list(metadata.submissions).map((item) => typeof item === "string" ? { submissionId: item } : item));
	return json(metadata[section] ?? ({ metricSets: [], modelViewId: null, customMetadata: {} } as Record<string, unknown>)[section]);
};

export default { name: "foundryml-model-dataset", prefix: `${prefix}/dataset`, handle } satisfies Service;

export const modelFunctions: Service = {
	name: "foundryml-model-function",
	prefix: `${prefix}/function`,
	handle,
};

export const modelUpdateFunctions: Service = {
	name: "foundryml-model-update-function",
	prefix: `${prefix}/update/function`,
	handle,
};
