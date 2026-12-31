import { pg } from "../db";
import { objectTypeDefs, resources } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import objectSets from "./object-set-service";
import ontology from "./ontology-metadata";

const prefix = "/advanced-search-around-service/api";

type Step = {
	abstractStepId?: string;
	objectType: string;
	linkType: { linkTypeRid: string; linkDirection: string };
	filter?: unknown;
	intersectingObjectSetRid?: string;
};
type Query = { originType: string; steps: Step[] };
type Link = {
	rid: string;
	definition: {
		oneToMany?: { objectTypeRidOneSide: string; objectTypeRidManySide: string };
	};
};

const objects = async (ctx: Ctx, objectSet: unknown): Promise<string[]> => {
	const response = await objectSets.handle({
		...ctx,
		method: "PUT",
		path: `${objectSets.prefix}/objectSets/objects`,
		body: async () => ({ objectSet, pageSize: 1000 }),
	});
	if (!response?.ok) throw new Error("Could not resolve search-around objects");
	const result = await response.json();
	return result.objectRids ?? [];
};

const staticSet = (objectRids: string[]) => ({
	type: "static",
	static: { objectRids },
});
const referencedSet = (objectSetRid: string) => ({
	type: "referenced",
	referenced: { objectSetRid },
});

export default {
	name: "advanced-search-around",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (ctx.method === "GET" && path === "/get-external-status") {
			const result = await pg`SELECT current_database() AS database`;
			return json({ status: "HEALTHY", database: result[0]?.database });
		}
		if (ctx.method !== "POST") return undefined;
		if (
			![
				"/generate-query-plan",
				"/generate-query-plan-debug",
				"/execute-query",
			].includes(path)
		)
			return undefined;
		const body = await ctx.body();
		const types = [
			...objectTypeDefs.map((def) => ({ name: def.id, rid: def.datasetRid })),
			...resources
				.filter(
					(resource) =>
						resource.type === "dataset" &&
						!objectTypeDefs.some((def) => def.datasetRid === resource.rid),
				)
				.map((resource) => ({ name: resource.name, rid: resource.rid })),
		];
		const canonicalType = (id: string) => {
			const resource = types.find((resource) =>
				[
					resource.name,
					resource.rid,
					`ri.ontology.main.object-type.${resource.name}`,
				].includes(id),
			);
			return resource
				? `ri.ontology.main.object-type.${resource.name}`
				: undefined;
		};
		if (path === "/execute-query") {
			const originObjects = await objects(
				ctx,
				typeof body?.originObjectSet === "string"
					? referencedSet(body.originObjectSet)
					: (body?.originObjectSet ?? staticSet([])),
			);
			const results = [];
			for (const query of (body?.queries ?? []) as Query[]) {
				const name = types.find(
					(resource) => canonicalType(resource.name) === query.originType,
				)?.name;
				let current = originObjects.filter(
					(rid) =>
						name &&
						rid.startsWith(`ri.phonograph2-objects.main.object.${name}.`),
				);
				const steps = [];
				for (const step of query.steps ?? []) {
					const links = [];
					const found = new Set<string>();
					for (const source of current) {
						let objectSet: unknown = {
							type: "searchAround",
							searchAround: {
								objectSet: staticSet([source]),
								linkTypeRid: step.linkType.linkTypeRid,
							},
						};
						if (step.filter)
							objectSet = {
								type: "filtered",
								filtered: { objectSet, filter: step.filter },
							};
						const targets = await objects(ctx, objectSet);
						const targetName = types.find(
							(resource) => canonicalType(resource.name) === step.objectType,
						)?.name;
						for (const target of targets) {
							if (
								!targetName ||
								!target.startsWith(
									`ri.phonograph2-objects.main.object.${targetName}.`,
								)
							)
								continue;
							found.add(target);
							links.push({
								linkTypeRid: step.linkType.linkTypeRid,
								sourceObjectRid:
									step.linkType.linkDirection === "REVERSE" ? target : source,
								targetObjectRid:
									step.linkType.linkDirection === "REVERSE" ? source : target,
							});
						}
					}
					const intersection = step.intersectingObjectSetRid
						? new Set(
								await objects(
									ctx,
									referencedSet(step.intersectingObjectSetRid),
								),
							)
						: undefined;
					current = [...found].filter(
						(rid) => !intersection || intersection.has(rid),
					);
					const allowed = new Set(current);
					steps.push({
						objects: current,
						links: links.filter((link) =>
							allowed.has(
								step.linkType.linkDirection === "REVERSE"
									? link.sourceObjectRid
									: link.targetObjectRid,
							),
						),
					});
				}
				results.push({ steps });
			}
			return json({ results, originObjects, warnings: [] });
		}
		const originTypes = (
			Array.isArray(body?.originTypes) ? body.originTypes : []
		) as string[];
		const missing = originTypes.find((type) => !canonicalType(type));
		if (missing)
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "AdvancedSearchAroundServiceService:ObjectTypeNotFound",
					parameters: { objectTypeRid: missing },
				},
				{ status: 404 },
			);
		if (body?.loops?.length)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "AdvancedSearchAroundServiceService:UnsupportedLoops",
					parameters: {},
				},
				{ status: 400 },
			);
		const response = await ontology.handle({
			...ctx,
			method: "POST",
			path: `${ontology.prefix}/ontology/linkTypesForObjectTypes`,
			body: async () => ({
				objectTypeVersions: Object.fromEntries(
					types.map((resource) => [
						`ri.ontology.main.object-type.${resource.name}`,
						1,
					]),
				),
			}),
		});
		if (!response?.ok)
			throw new Error("Could not load search-around link types");
		const metadata = await response.json();
		const links = [
			...new Map(
				(Object.values(metadata.linkTypes).flat() as Link[]).map((link) => [
					link.rid,
					link,
				]),
			).values(),
		];
		let queryPaths: Query[] = originTypes.map((type) => ({
			originType: canonicalType(type) as string,
			steps: [],
		}));
		for (const step of body?.steps ?? []) {
			const next: Query[] = [];
			for (const query of queryPaths) {
				const source = query.steps.at(-1)?.objectType ?? query.originType;
				for (const link of links) {
					const sides = link.definition.oneToMany;
					if (!sides) continue;
					const forward = sides.objectTypeRidOneSide === source;
					if (!forward && sides.objectTypeRidManySide !== source) continue;
					const target = forward
						? sides.objectTypeRidManySide
						: sides.objectTypeRidOneSide;
					const direction = forward ? "FORWARD" : "REVERSE";
					if (
						step.links?.type === "definedLinkType" &&
						!step.links.definedLinkType.linkTypes.some(
							(candidate: Step["linkType"]) =>
								candidate.linkTypeRid === link.rid &&
								(!candidate.linkDirection ||
									candidate.linkDirection === "ANY" ||
									candidate.linkDirection === direction),
						)
					)
						continue;
					const constraint = step.objectTypes?.definedObjectType;
					if (
						constraint &&
						!constraint.objectTypes?.some(
							(type: string) => canonicalType(type) === target,
						)
					)
						continue;
					next.push({
						originType: query.originType,
						steps: [
							...query.steps,
							{
								abstractStepId: step.id,
								objectType: target,
								linkType: { linkTypeRid: link.rid, linkDirection: direction },
								filter: constraint?.filter,
								intersectingObjectSetRid: constraint?.intersectingObjectSetRid,
							},
						],
					});
				}
			}
			queryPaths = next;
		}
		return json({
			queryPaths: queryPaths.filter((query) => query.steps.length > 0),
			warnings: [],
		});
	},
} satisfies Service;
