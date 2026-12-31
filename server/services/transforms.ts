import { kvGet } from "../db";
import { invalidArgument } from "../lib/conjure";
import { loadProviders } from "../lib/llm-providers";
import { type Ctx, json, type Service } from "../router";
import { logicModelDefinitions } from "./_logic-contracts";
import { handleEddie } from "./eddie";
import { functionVersionsOf, getFunctionSource, getFunctionSpec, listPublishedFunctions } from "./function-registry";
import { listSparkProfiles } from "./spark-configuration-service";

type Ref = { transformId: string; version: { major: number; minor?: number; patch?: number } };
type Obj = Record<string, any>;
const version = (v: Ref["version"]) => `${v.major}.${v.minor ?? 0}.${v.patch ?? 0}`;
const refs = async (input: Obj): Promise<Ref[]> => {
	const state = await kvGet<{ installed: Ref[]; grants: Record<string, Ref[]> }>("external-transforms", "state");
	const pipeline = input.scope?.pipeline?.pipelineRid;
	return pipeline ? state?.grants[pipeline] ?? [] : state?.installed ?? [];
};
const definition = (ref: Ref) => {
	const spec = getFunctionSpec(ref.transformId, version(ref.version));
	return spec ? { ...spec, id: ref.transformId, version: ref.version } : undefined;
};
const model = (identifier: { modelId: string; version: Ref["version"] }) => {
	const spec = getFunctionSpec(identifier.modelId, version(identifier.version));
	return { identifier, model: spec ? { type: "modelResult", modelResult: { model: { ...spec, id: identifier.modelId, version: identifier.version } } } : { type: "errorDetails", errorDetails: { errors: [{ type: "notFound", notFound: { modelId: identifier.modelId } }] } } };
};
const modelIds = (rid: string) => (functionVersionsOf(rid) ?? []).map((v) => {
	const [major, minor, patch] = v.split(".").map(Number);
	return { modelId: rid, version: { major, minor, patch } };
});
const settings = async (input: Obj) => {
	const profiles = (await listSparkProfiles()).filter((p) => !input.repositoryRid || !p.repositoryRids || p.repositoryRids.includes(input.repositoryRid));
	return { computeProfiles: profiles.map((p) => ({ id: p.name, name: p.name, availableArguments: {}, requiredProfiles: {}, backendSpecificDisplayProperties: {} })), configuration: {}, defaultComputeProfile: profiles[0]?.name, sparkProfiles: profiles };
};
const handle = async (ctx: Ctx) => {
	const action = ctx.path.split("/transformations/")[1];
	const get = new Set(["all", "all-models", "backends"]);
	const post = new Set(["available-backend-settings", "available-backend-settings-v2", "available-installed-transforms", "external-model-definitions", "external-model-versions", "installed-transform-implementations", "installed-transforms", "available-logical-types", "logical-types"]);
	if (!(ctx.method === "GET" && get.has(action) || ctx.method === "POST" && post.has(action) || ctx.method === "PUT" && action === "external-model-search")) return undefined;
	const input = ctx.method === "GET" ? {} : await ctx.body();
	if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument();
	if (action === "available-backend-settings" || action === "available-backend-settings-v2") return json(await settings(input));
	if (action === "backends") return json({ backends: (await listSparkProfiles()).length ? ["Spark"] : [] });
	if (action === "all-models") {
		await loadProviders();
		return json({ allModelDefinitions: logicModelDefinitions() });
	}
	if (action === "external-model-definitions") {
		if (!Array.isArray(input.models) || input.models.some((m: Obj) => typeof m?.modelId !== "string" || !Number.isInteger(m?.version?.major))) return invalidArgument();
		return json({ loadedModels: input.models.map(model) });
	}
	if (action === "external-model-versions") {
		if (typeof input.modelId !== "string") return invalidArgument();
		return json({ models: modelIds(input.modelId).map(model) });
	}
	if (action === "external-model-search") {
		if (input.query !== undefined && typeof input.query !== "string") return invalidArgument();
		const validFilter = (filter: Obj | undefined): boolean => {
			if (filter === undefined) return true;
			if (!filter || typeof filter.type !== "string") return false;
			if (filter.type === "andFilter" || filter.type === "orFilter") return Array.isArray(filter[filter.type]?.filters) && filter[filter.type].filters.every(validFilter);
			if (filter.type === "stringSearch") return typeof filter.stringSearch?.searchQuery === "string";
			return false;
		};
		if (!validFilter(input.filter)) return invalidArgument("Default:InvalidArgument", { field: "filter", message: "Unsupported search predicate" });
		const matches = (filter: Obj | undefined, fn: Obj): boolean => {
			if (!filter) return true;
			if (filter.type === "andFilter") return (filter.andFilter.filters ?? []).every((f: Obj) => matches(f, fn));
			if (filter.type === "orFilter") return (filter.orFilter.filters ?? []).some((f: Obj) => matches(f, fn));
			const value = filter.stringSearch?.searchQuery;
			return typeof value !== "string" || `${fn.displayName} ${fn.rid}`.toLowerCase().includes(value.toLowerCase());
		};
		const found = listPublishedFunctions(input.query).filter((fn) => matches(input.filter, fn)).flatMap((fn) => modelIds(fn.rid).slice(0, 1));
		const start = Number(input.pageToken ?? 0);
		const size = input.pageSize ?? 30;
		if (!Number.isInteger(start) || start < 0 || !Number.isInteger(size) || size < 1 || size > 1000) return invalidArgument();
		return json({ loadedModels: found.slice(start, start + size).map(model), pageToken: start + size < found.length ? String(start + size) : undefined });
	}
	const installed = await refs(input);
	if (action === "all") {
		const response = await handleEddie({ ...ctx, path: "/eddie/api/transformations/all" });
		if (!response) return undefined;
		const result = await response.json();
		result.allTransformDefinitions.push(...installed.map(definition).filter(Boolean));
		result.backendInformation.Spark.supportsExternalTransforms = installed.length > 0;
		result.backendInformation.Spark.supportedTransforms = result.allTransformDefinitions.map((d: Obj) => ({ id: d.id, version: d.version }));
		return json(result);
	}
	if (action === "available-installed-transforms") return json({ transforms: installed.filter((r) => definition(r)) });
	if (action === "available-logical-types" || action === "logical-types") {
		const definitions = installed.flatMap((r) => getFunctionSpec(r.transformId, version(r.version))?.logicalTypes ?? []) as Obj[];
		if (action === "available-logical-types") return json({ logicalTypes: definitions.map((d) => ({ id: d.id, version: d.version })) });
		if (!Array.isArray(input.logicalTypes) || input.logicalTypes.some((r: Obj) => !r || typeof r.id !== "string" || !Number.isInteger(r.version?.major))) return invalidArgument();
		return json({ definitions: definitions.filter((d) => input.logicalTypes.some((r: Obj) => r.id === d.id && version(r.version) === version(d.version))) });
	}
	if (!Array.isArray(input.transforms) || input.transforms.some((r: Obj) => !r || typeof (r.transformId ?? r.id) !== "string" || !Number.isInteger(r.version?.major))) return invalidArgument();
	const selected = installed.filter((r) => input.transforms.some((wanted: Obj) => (wanted.transformId ?? wanted.id) === r.transformId && wanted.version && version(wanted.version) === version(r.version)));
	if (action === "installed-transforms") return json({ definitions: selected.map(definition).filter(Boolean) });
	return json({ implementations: selected.map((r) => ({ transform: r, implementation: getFunctionSource(r.transformId, version(r.version)) })).filter((r) => r.implementation) });
};
export default { name: "transforms", prefix: "/eddie/api/transformations", handle } satisfies Service;
export const aiFdeTransforms: Service = { name: "ai-fde-transforms", prefix: "/ai-fde/api/transformations", handle };
