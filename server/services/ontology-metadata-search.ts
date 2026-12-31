import { kvGet } from "../db";
import { readabilityFor } from "../lib/access";
import { embed, LOCAL_EMBEDDING_MODEL } from "../lib/embeddings";
import {
	customInterfaceTypes,
	customSharedPropertyTypes,
	customTypeGroups,
	versionRid,
} from "../lib/ontology-changes";
import { json, type Ctx } from "../router";
import {
	allObjectTypes,
	matchesClause,
	matchesEntityClause,
} from "./ontology-metadata";

const ontologyRid = "ri.ontology.main.ontology.fossantir";
const searchableText = (type: ReturnType<typeof allObjectTypes>[number]) =>
	`${type.apiName} ${type.displayMetadata.displayName} ${type.displayMetadata.description ?? ""}`;

type Request = {
	query?: string;
	searchText?: string;
	semanticSearchQuery?: string;
	clause?: Parameters<typeof matchesClause>[1];
	ontologyRids?: string[];
	includedObjectTypeRids?: string[];
	excludedObjectTypeRids?: string[];
	pageSize?: number;
	pageSizeLimit?: number;
	pageToken?: string;
	sort?: { order?: string };
};

const page = <T>(rows: T[], request: Request) => {
	const offset = Math.max(0, Math.floor(Number(request.pageToken) || 0));
	const limit = Math.min(
		500,
		Math.max(1, Math.floor(Number(request.pageSizeLimit ?? request.pageSize) || 100)),
	);
	return {
		rows: rows.slice(offset, offset + limit),
		totalResults: rows.length,
		nextPageToken: offset + limit < rows.length ? String(offset + limit) : null,
	};
};

export const ontologyMetadataSearch = async (ctx: Ctx, rest: string) => {
	if (
		ctx.method === "GET" &&
		rest === "/ontology/search/v0/objectTypeSemanticSearchStatus"
	) {
		const types = allObjectTypes();
		const changes = await kvGet<{ version?: number }>("fossantir", "ontology-changes");
		const { vectors } = await embed(
			types.map(searchableText),
			LOCAL_EMBEDDING_MODEL,
		);
		const indexedObjectTypes = vectors.filter((vector) =>
			vector.some((value) => value !== 0),
		).length;
		return json({
			status: indexedObjectTypes ? "READY" : "EMPTY",
			isEnabled: indexedObjectTypes > 0,
			enabled: indexedObjectTypes > 0,
			indexedObjectTypes,
			indexVersion: changes?.version ?? 0,
		});
	}
	if (
		ctx.method !== "POST" ||
		![
			"/ontology/search/v0/objectTypes",
			"/ontology/search/v0/searchTitleInCombinedEntityType",
		].includes(rest)
	)
		return undefined;
	const request = ((await ctx.body()) ?? {}) as Request;
	const query = String(request.searchText ?? request.query ?? "").toLowerCase();
	const inOntology =
		!request.ontologyRids?.length || request.ontologyRids.includes(ontologyRid);
	const matchesText = (name: string, apiName: string) =>
		`${name} ${apiName}`.toLowerCase().includes(query);
	const readable = await readabilityFor();
	const objects = allObjectTypes().filter(
		(objectType) =>
			readable(objectType.datasetRid) &&
			inOntology &&
			(!request.includedObjectTypeRids?.length ||
				request.includedObjectTypeRids.includes(objectType.rid)) &&
			!request.excludedObjectTypeRids?.includes(objectType.rid) &&
			matchesClause(objectType, request.clause) &&
			matchesText(objectType.displayMetadata.displayName, objectType.apiName),
	);
	const direction = request.sort?.order === "DESCENDING" ? -1 : 1;
	objects.sort(
		(a, b) =>
			a.displayMetadata.displayName.localeCompare(b.displayMetadata.displayName) *
			direction,
	);
	if (rest === "/ontology/search/v0/objectTypes") {
		if (request.semanticSearchQuery) {
			const { vectors } = await embed(
				[request.semanticSearchQuery, ...objects.map(searchableText)],
				LOCAL_EMBEDDING_MODEL,
			);
			const scores = new Map(objects.map((type, index) => [
				type.rid,
				vectors[0].reduce((score, value, i) => score + value * vectors[index + 1][i], 0),
			]));
			objects.sort((a, b) => (scores.get(b.rid) ?? 0) - (scores.get(a.rid) ?? 0));
		}
		const { rows, ...paging } = page(objects, request);
		return json({ objectTypes: rows, ...paging });
	}
	const objectEntities = objects.map((objectType) => ({
		type: "objectType",
		objectType: { objectType, ontologyRid, ontologyVersion: versionRid() },
	}));
	const customEntities = [
		["interfaceType", customInterfaceTypes()],
		["sharedPropertyType", customSharedPropertyTypes()],
		["typeGroup", customTypeGroups()],
	] as const;
	const entities = [
		...objectEntities,
		...customEntities.flatMap(([type, items]) =>
			items
				.filter(
					(entity) =>
						inOntology &&
						matchesEntityClause(entity, request.clause) &&
						matchesText(
							entity.displayMetadata?.displayName ?? "",
							entity.apiName ?? entity.id ?? "",
						),
				)
				.map((entity) => ({
					type,
					[type]: { [type]: entity, ontologyRid, ontologyVersion: versionRid() },
				})),
		),
	];
	const { rows, ...paging } = page(entities, request);
	return json({ entities: rows, ...paging });
};
