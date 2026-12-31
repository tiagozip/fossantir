import { readabilityFor } from "../lib/access";
import { lineageEdges } from "../lib/dataset-lineage";
import { explicitEdges } from "../lib/dependency-graph";
import { byRid, linkTypeDefs, objectTypeDefs, resources } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { allActionTypes } from "./objects-writeback";
import { quiverArtifacts } from "./quiver";
import { workshopModules } from "./workshop";

const prefix = "/foundry-dependency-service/api";
const legacyPrefix = "/provenance/api";
const routes = new Set([
	"get-dependencies",
	"batch-get-dependencies",
	"get-tagged-dependents-all-versions",
	"batch-get-tagged-dependents-all-versions",
	"get-tagged-dependents-at-dependency-version",
	"batch-get-tagged-dependents-at-dependency-version",
]);

const kinds: [string, string][] = [
	["ri.actions.main.action-type.", "actionType"],
	["ri.workshop.main.module.", "workshop"],
	["ri.quiver.main.artifact.", "quiverArtifact"],
	["ri.quiver.main.analysis.", "quiverDashboard"],
	["ri.slate.main.document.", "slate"],
	["ri.opus.main.graph.", "vertexGraph"],
	["ri.opus.main.model-graph.", "vertexGraph"],
	["ri.ontology.main.object-type.", "objectType"],
	["ri.ontology.main.link-type.", "linkType"],
	["ri.ontology.main.property.", "propertyType"],
	["ri.ontology.main.shared-property.", "sharedPropertyType"],
	["ri.ontology.main.interface.", "interfaceType"],
	["ri.foundry.main.dataset.", "dataset"],
	["ri.function-registry.main.function.", "function"],
];

const kindOf = (rid: string) =>
	kinds.find(([start]) => rid.startsWith(start))?.[1];

const ridOf = (value: unknown): string | undefined => {
	if (typeof value === "string") return value;
	if (!value || typeof value !== "object") return;
	const union = value as Record<string, unknown>;
	const variant = union[String(union.type)];
	if (typeof variant === "string") return variant;
	if (!variant || typeof variant !== "object") return;
	const inner = variant as Record<string, unknown>;
	const rid = inner.propertyRid ?? inner.widgetRid ?? inner.rid;
	return typeof rid === "string" ? rid : undefined;
};

const exists = (rid: string) => {
	if (byRid(rid)) return true;
	if (
		lineageEdges().some((edge) => edge.from === rid || edge.to === rid) ||
		explicitEdges().some(
			(edge) => edge.dependent === rid || edge.dependency === rid,
		)
	)
		return true;
	const object = /^ri\.ontology\.main\.object-type\.(.+)$/.exec(rid)?.[1];
	if (object)
		return (
			objectTypeDefs.some((def) => def.id === object) ||
			resources.some(
				(resource) => resource.type === "dataset" && resource.name === object,
			)
		);
	const link = /^ri\.ontology\.main\.link-type\.(.+)$/.exec(rid)?.[1];
	if (link) return linkTypeDefs.some((def) => def.id === link);
	return (
		rid.startsWith("ri.ontology.") ||
		allActionTypes().some((action) => action.metadata.rid === rid)
	);
};

const tail = (rid: string) => rid.slice(rid.lastIndexOf(".") + 1);

const mentions = (haystack: unknown, rid: string) => {
	const text = JSON.stringify(haystack ?? null);
	return text.includes(`"${rid}"`) || text.includes(`"${tail(rid)}"`);
};

const derivedEdges = () => {
	const edges: [string, string][] = [];
	for (const def of objectTypeDefs) {
		const rid = `ri.ontology.main.object-type.${def.id}`;
		const dataset = resources.find(
			(resource) => resource.type === "dataset" && resource.name === def.id,
		);
		if (dataset) edges.push([rid, dataset.rid]);
	}
	for (const def of linkTypeDefs) {
		for (const object of [def.fromObjectType, def.toObjectType])
			edges.push([def.rid, `ri.ontology.main.object-type.${object}`]);
	}
	for (const action of allActionTypes()) {
		const { rid, apiName } = action.metadata;
		const object = /^(?:create|modify|delete)-(.+)$/.exec(apiName)?.[1];
		if (!object) continue;
		edges.push([rid, `ri.ontology.main.object-type.${object}`]);
		for (const parameter of Object.values(
			action.metadata.parameters as Record<string, { id: string }>,
		))
			edges.push([rid, `ri.ontology.main.property.${object}.${parameter.id}`]);
	}
	for (const module of workshopModules()) {
		const used = module.metadata?.ontologyEntitiesUsed as
			| Record<string, unknown>
			| undefined;
		if (!used) continue;
		for (const object of Object.keys(
			(used.objectTypes as Record<string, unknown>) ?? {},
		))
			edges.push([
				module.rid,
				object.startsWith("ri.")
					? object
					: `ri.ontology.main.object-type.${object}`,
			]);
		for (const link of (used.linkTypes as string[]) ?? [])
			edges.push([
				module.rid,
				link.startsWith("ri.") ? link : `ri.ontology.main.link-type.${link}`,
			]);
		for (const action of (used.actionTypes as string[]) ?? [])
			edges.push([
				module.rid,
				action.startsWith("ri.")
					? action
					: `ri.actions.main.action-type.${action}`,
			]);
	}
	const latest = new Map<string, unknown>();
	for (const artifact of quiverArtifacts())
		latest.set(artifact.artifactRid, artifact.provenance);
	for (const [artifactRid, provenance] of latest) {
		for (const def of objectTypeDefs) {
			const rid = `ri.ontology.main.object-type.${def.id}`;
			if (mentions(provenance, rid)) edges.push([artifactRid, rid]);
		}
		for (const def of linkTypeDefs)
			if (mentions(provenance, def.rid)) edges.push([artifactRid, def.rid]);
		for (const action of allActionTypes())
			if (mentions(provenance, action.metadata.rid))
				edges.push([artifactRid, action.metadata.rid]);
	}
	return edges;
};

const graph = (tag?: string) => {
	const seen = new Set<string>();
	const pairs: [string, string][] = [];
	const add = (dependent: string, dependency: string) => {
		const key = `${dependent}\n${dependency}`;
		if (seen.has(key)) return;
		seen.add(key);
		pairs.push([dependent, dependency]);
	};
	for (const [dependent, dependency] of derivedEdges())
		add(dependent, dependency);
	if (!tag)
		for (const edge of lineageEdges())
			if (edge.kind === "pipeline" || edge.kind === "code")
				add(edge.to, edge.from);
	for (const edge of explicitEdges())
		if (!tag || !edge.tag || edge.tag === tag)
			add(edge.dependent, edge.dependency);
	return pairs;
};

const ref = (rid: string, version?: string) => {
	const type = kindOf(rid) ?? "unknown";
	return { type, [type]: version ? { rid, version } : { rid } };
};

const dependencyRef = (rid: string) => {
	const type = kindOf(rid) ?? "unknown";
	if (type === "propertyType") {
		const objectTypeRid = `ri.ontology.main.object-type.${rid.split(".")[4]}`;
		return { type, [type]: { objectTypeRid, propertyRid: rid } };
	}
	return { type, [type]: rid };
};

const versionOf = (value: unknown): string | undefined => {
	if (typeof value === "string") return value;
	if (!value || typeof value !== "object") return undefined;
	const obj = value as Record<string, unknown>;
	if (obj.type === "semantic" && obj.semantic && typeof obj.semantic === "object") {
		const sem = obj.semantic as { major?: unknown; minor?: unknown; patch?: unknown };
		return `${sem.major ?? 0}.${sem.minor ?? 0}.${sem.patch ?? 0}`;
	}
	return undefined;
};

const answer = (
	operation: string,
	request: Record<string, unknown>,
	readable: (rid: string) => boolean,
) => {
	const tag = typeof request.tag === "string" ? request.tag : undefined;
	if (operation.endsWith("get-dependencies")) {
		const search = request.dependentSearchType as
			| Record<string, Record<string, unknown>>
			| undefined;
		const rid =
			ridOf(search?.[String(search?.type)]?.rid) ?? ridOf(request.dependentRid);
		const wanted = new Set(
			Array.isArray(request.dependencyType) ? request.dependencyType : [],
		);
		const dependencies = graph(tag)
			.filter(([dependent, dependency]) => dependent === rid && readable(dependency))
			.map(([, dependency]) => dependencyRef(dependency))
			.filter((entry) => wanted.size === 0 || wanted.has(entry.type));
		return { dependencies, nextPageToken: null };
	}
	const rid =
		ridOf(request.dependencyRid) ??
		ridOf(request.dependency) ??
		ridOf(request.rid);
	const versionRef = request.dependency as Record<string, unknown> | undefined;
	const nestedRef = versionRef?.[String(versionRef?.type)] as Record<string, unknown> | undefined;
	const version = versionOf(nestedRef?.version);
	const selection = nestedRef?.version as { type?: string; range?: { range?: string; alwaysIncludePreRelease?: boolean } } | undefined;
	const range = selection?.type === "range" ? selection.range : undefined;
	const matches = operation.endsWith("at-dependency-version") && (version || range)
		? explicitEdges()
			.filter((edge) => edge.dependency === rid && edge.dependencyVersion && (!tag || !edge.tag || edge.tag === tag) &&
				(range?.range ? Bun.semver.satisfies(range.alwaysIncludePreRelease ? edge.dependencyVersion.split("-")[0] : edge.dependencyVersion, range.range) : edge.dependencyVersion === version))
			.map((edge): [string, string] => [edge.dependent, edge.dependency])
		: graph(tag);
	const wanted = new Set(
		Array.isArray(request.dependentTypes) ? request.dependentTypes : [],
	);
	const dependents = [...new Set(matches.filter(([dependent, dependency]) => dependency === rid && readable(dependent)).map(([dependent]) => dependent))]
		.map((dependent) => ref(dependent))
		.filter((entry) => wanted.size === 0 || wanted.has(entry.type))
		.map((dependent) => ({ dependent: { type: "dependent", dependent } }));
	return { dependents, nextPageToken: null };
};

export default {
	name: "foundry-dependency-service",
	prefix,
	async handle(ctx: Ctx) {
		const route = ctx.path.startsWith(prefix)
			? ctx.path.slice(prefix.length)
			: ctx.path.slice(legacyPrefix.length);
		const operation = route.slice("/dependencies/".length);
		if (
			ctx.method !== "PUT" ||
			(!ctx.path.startsWith(prefix) && !ctx.path.startsWith(legacyPrefix)) ||
			!route.startsWith("/dependencies/") ||
			!routes.has(operation)
		)
			return;
		const body = await ctx.body();
		const requests = operation.startsWith("batch-") ? body.requests : [body];
		if (!Array.isArray(requests))
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "FoundryDependencyService:InvalidRequest",
				},
				{ status: 400 },
			);
		for (const request of requests) {
			const search = request?.dependentSearchType;
			const rid =
				ridOf(search?.[search?.type]?.rid) ??
				ridOf(request?.dependencyRid) ??
				ridOf(request?.dependency) ??
				ridOf(request?.dependentRid) ??
				ridOf(request?.rid);
			if (rid && !exists(rid))
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "FoundryDependencyService:ResourceNotFound",
					},
					{ status: 404 },
				);
		}
		const readable = await readabilityFor();
		if (operation.startsWith("batch-"))
			return json({
				responses: requests.map((request) =>
					answer(operation, request ?? {}, readable),
				),
			});
		return json(answer(operation, body ?? {}, readable));
	},
} satisfies Service;
