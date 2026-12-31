import { persistentMap } from "./persistent-state";

type Json = Record<string, unknown>;
export type EvaluationPipeline = {
	objectiveRid: string;
	kind: "inference" | "metrics";
	locator: Json;
	pipeline: { status: { type: "pending" }; generation: number; sparkProfiles: unknown };
};
const { map, save } = await persistentMap<string, EvaluationPipeline>("foundryml-evaluation-config", "pipelines");
const stable = (value: unknown): string => {
	if (Array.isArray(value)) return JSON.stringify(value.map(stable));
	if (value && typeof value === "object") return JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)]));
	return JSON.stringify(value) ?? "null";
};
const keyOf = (objectiveRid: string, kind: string, locator: Json) => stable([objectiveRid, kind, locator]);
export const evaluationPipelineOf = (objectiveRid: string, kind: "inference" | "metrics", locator: Json) => map.get(keyOf(objectiveRid, kind, locator));
export const ensureEvaluationPipeline = async (objectiveRid: string, kind: "inference" | "metrics", locator: Json, sparkProfiles: unknown) => {
	const key = keyOf(objectiveRid, kind, locator);
	const existing = map.get(key);
	if (existing) return existing;
	const entry: EvaluationPipeline = { objectiveRid, kind, locator, pipeline: { status: { type: "pending" }, generation: 1, sparkProfiles } };
	map.set(key, entry);
	await save();
	return entry;
};
export const updateEvaluationPipelines = async (objectiveRid: string, profiles: unknown, dataId?: string) => {
	for (const entry of map.values()) {
		if (entry.objectiveRid !== objectiveRid || (dataId && entry.locator.evaluationDataConfigId !== dataId)) continue;
		entry.pipeline.sparkProfiles = profiles;
		if (dataId) entry.pipeline.generation++;
	}
	await save();
};
export const removeEvaluationPipelines = async (objectiveRid: string, dataId: string) => {
	for (const [key, entry] of map) {
		if (entry.objectiveRid === objectiveRid && entry.locator.evaluationDataConfigId === dataId) map.delete(key);
	}
	await save();
};
