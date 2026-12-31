import { explicitEdges, setDependencies } from "../lib/dependency-graph";
import { persistentMap } from "../lib/persistent-state";
import { json, type Ctx, type Service } from "../router";

type Value = Record<string, unknown>;
type Dependent = { branch: string; resource: unknown; dependencies: unknown[]; tags: unknown[] };
const { map: dependents, save } = await persistentMap<string, Dependent>("ontology-provenance", "dependents");
const record = (value: unknown): Value => value && typeof value === "object" && !Array.isArray(value) ? value as Value : {};
const identifier = (entity: unknown): string => {
	if (typeof entity === "string") return entity;
	const union = record(entity);
	const value = typeof union.type === "string" ? union[union.type] ?? entity : entity;
	if (typeof value === "string") return value;
	const item = record(value);
	return String(item.rid ?? item.propertyType ?? item.objectTypeRid ?? item.objectType ?? item.functionRid ?? "");
};
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const resourceOf = (body: Value) => body.taggedDependent ?? body.dependent ?? body.resource;
const branchOf = (body: Value) => String(body.globalBranchRid ?? "main");
const keyOf = (rid: string, branch: string) => JSON.stringify([branch, rid]);
const page = (body: Value, entity: unknown) => {
	const rid = identifier(entity);
	const branch = branchOf(body);
	const matching = [...dependents.values()].filter((entry) => entry.branch === branch && (body.tag === undefined || entry.tags.includes(body.tag)) && entry.dependencies.some((dependency) => identifier(dependency) === rid));
	const offset = Math.max(0, Number(body.pageToken) || 0);
	const size = Math.max(1, Math.min(500, Number(body.pageSize) || 100));
	return { taggedDependentPageItems: matching.slice(offset, offset + size).map((entry) => entry.resource), nextPageToken: offset + size < matching.length ? String(offset + size) : null };
};
const handle = async (ctx: Ctx) => {
	if (ctx.method !== "PUT") return undefined;
	const operation = ctx.path.split("/").at(-1);
	if (!["registerDependency", "tagDependent", "getTaggedDependentsForOntologyEntity", "getTaggedDependentsForOntologyEntityIdentifier", "batchGetTaggedDependentsForOntologyEntityIdentifier", "getDependencyForResource", "getDependencyForResourceV2"].includes(operation ?? "")) return undefined;
	const body = record(await ctx.body());
	if (operation === "registerDependency" || operation === "tagDependent") {
		const resource = resourceOf(body);
		const rid = identifier(resource);
		if (!rid) return invalid();
		const branch = branchOf(body);
		const key = keyOf(rid, branch);
		const entry = dependents.get(key) ?? { resource, branch, dependencies: [], tags: [] };
		if (operation === "registerDependency") {
			const dependencies = body.dependencies ?? (body.ontologyEntity ? [body.ontologyEntity] : body.dependency ? [body.dependency] : undefined);
			if (!Array.isArray(dependencies) || dependencies.some((dependency) => !identifier(dependency))) return invalid();
			entry.dependencies = [...new Map([...entry.dependencies, ...dependencies].map((dependency) => [identifier(dependency), dependency])).values()];
			if (branch === "main") await setDependencies(rid, [...explicitEdges().filter((edge) => edge.dependent === rid).map((edge) => ({ rid: edge.dependency, tag: edge.tag })), ...dependencies.map((dependency) => ({ rid: identifier(dependency), tag: typeof body.tag === "string" ? body.tag : undefined }))]);
		}
		if (body.tag !== undefined && !entry.tags.includes(body.tag)) entry.tags.push(body.tag);
		dependents.set(key, entry);
		await save();
		return new Response(null, { status: 204 });
	}
	if (operation === "batchGetTaggedDependentsForOntologyEntityIdentifier") {
		const entities = body.ontologyEntityIdentifiers;
		if (!Array.isArray(entities)) return invalid();
		return json({ responses: entities.map((entity) => ({ ontologyEntityIdentifier: entity, ...page(body, entity) })) });
	}
	if (operation?.startsWith("getTaggedDependents")) {
		const entity = body.ontologyEntityIdentifier ?? body.ontologyEntity;
		if (!identifier(entity)) return invalid();
		return json(page(body, entity));
	}
	const rid = identifier(resourceOf(body) ?? body.resourceRid);
	if (!rid) return invalid();
	const entry = dependents.get(keyOf(rid, branchOf(body)));
	return json({ dependencies: entry?.dependencies ?? [] });
};

export default { name: "experimental-ontology-provenance", prefix: "/ai-fde/api/provenance", handle } satisfies Service;
export const ontologyProvenance = { name: "ontology-experimental-provenance", prefix: "/ontology-metadata/api/provenance", handle } satisfies Service;
