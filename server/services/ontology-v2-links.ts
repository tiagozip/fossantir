import { interfaceLinkOf, objectTraits } from "../lib/ontology-changes";
import { type Ctx, json, type Service } from "../router";
import { allLinkTypes, allObjectTypes } from "./ontology-metadata";
import { loadObjectRows, pageObjectSet } from "./object-set-service";

const prefix = "/api/v2/ontologies";
const route =
	/^\/api\/v2\/ontologies\/([^/]+)\/objects\/([^/]+)\/([^/]+)\/links\/([^/]+)(?:\/([^/]+))?$/;
const defaultPageSize = 100;
const maxPageSize = 1000;

type Hop = {
	linkTypeRid: string;
	relationSide?: "TARGET";
	targetRid: string;
};
type InterfaceHop = { interfaceLinkTypeRid: string };
type ObjectTypeInfo = { id: string; rid: string; apiName: string };
type Value = { type: string } & Record<string, unknown>;

const objectRid = (typeId: string, pk: string) =>
	`ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(pk)}`;

const plain = (value: Value | undefined) =>
	value?.type ? value[value.type] : undefined;

const objectTypeNamed = (apiName: string) =>
	(allObjectTypes() as ObjectTypeInfo[]).find((type) => type.apiName === apiName);

const concreteHop = (typeRid: string, apiName: string): Hop | undefined => {
	for (const link of allLinkTypes() as {
		rid: string;
		definition?: {
			oneToMany?: {
				objectTypeRidOneSide: string;
				objectTypeRidManySide: string;
				oneToManyLinkMetadata?: { apiName?: string };
				manyToOneLinkMetadata?: { apiName?: string };
			};
		};
	}[]) {
		const pair = link.definition?.oneToMany;
		if (!pair) continue;
		if (
			pair.objectTypeRidOneSide === typeRid &&
			pair.oneToManyLinkMetadata?.apiName === apiName
		)
			return { linkTypeRid: link.rid, targetRid: pair.objectTypeRidManySide };
		if (
			pair.objectTypeRidManySide === typeRid &&
			pair.manyToOneLinkMetadata?.apiName === apiName
		)
			return {
				linkTypeRid: link.rid,
				relationSide: "TARGET",
				targetRid: pair.objectTypeRidOneSide,
			};
	}
	return undefined;
};

const interfaceHop = (typeId: string, apiName: string): InterfaceHop | undefined => {
	for (const item of objectTraits(typeId)?.interfaces ?? [])
		for (const linkRid of Object.keys(item.links ?? {}))
			if (interfaceLinkOf(linkRid)?.link.metadata?.apiName === apiName)
				return { interfaceLinkTypeRid: linkRid };
	return undefined;
};

const linkedSet = (sourceRid: string, hop: Hop | InterfaceHop) => {
	const objectSet = { type: "static", static: { objectRids: [sourceRid] } };
	if ("interfaceLinkTypeRid" in hop)
		return {
			type: "interfaceLinkSearchAround",
			interfaceLinkSearchAround: {
				objectSet,
				interfaceLinkTypeRid: hop.interfaceLinkTypeRid,
			},
		};
	return {
		type: "searchAround",
		searchAround: {
			objectSet,
			linkTypeRid: hop.linkTypeRid,
			relationSide: hop.relationSide,
		},
	};
};

const v2Object = (
	object: {
		objectTypeId: string;
		title?: string;
		primaryKey: Record<string, Value>;
		properties: Record<string, Value>;
	},
	select: string[],
) => {
	const propertyPrefix = `ri.ontology.main.property.${object.objectTypeId}.`;
	const properties = Object.fromEntries(
		Object.entries(object.properties)
			.filter(([rid]) => rid.startsWith(propertyPrefix))
			.map(([rid, value]) => [rid.slice(propertyPrefix.length), plain(value)])
			.filter(([name]) => !select.length || select.includes(name)),
	);
	return {
		__apiName: object.objectTypeId,
		__primaryKey: plain(Object.values(object.primaryKey)[0]),
		__title: object.title,
		...properties,
	};
};

const sortOf = (orderBy: string | null) =>
	orderBy
		? orderBy.split(",").map((part) => {
				const [propertyId, direction] = part.split(":");
				return {
					propertyId,
					sortOrder:
						direction?.toLowerCase() === "desc" ? "DESCENDING" : "ASCENDING",
				};
			})
		: [];

const notFound = (errorName: string, parameters: Record<string, unknown>) =>
	json({ errorCode: "NOT_FOUND", errorName, parameters }, { status: 404 });

const invalid = (errorName: string, parameters: Record<string, unknown>) =>
	json({ errorCode: "INVALID_ARGUMENT", errorName, parameters }, { status: 400 });

const selectOf = (select: string[]) =>
	select.length ? { selected: { propertyIds: select } } : undefined;

const resolveSource = async (
	objectTypeApiName: string,
	primaryKey: string,
	linkApiName: string,
) => {
	const objectType = objectTypeNamed(objectTypeApiName);
	if (!objectType)
		return {
			error: notFound("ObjectTypeNotFound", {
				objectType: objectTypeApiName,
			}),
		};
	const hop =
		concreteHop(objectType.rid, linkApiName) ??
		interfaceHop(objectType.id, linkApiName);
	if (!hop)
		return {
			error: notFound("LinkTypeNotFound", {
				objectType: objectTypeApiName,
				linkType: linkApiName,
			}),
		};
	const sourceRid = objectRid(objectType.id, primaryKey);
	if (!(await loadObjectRows([sourceRid])).has(sourceRid))
		return {
			error: notFound("ObjectNotFound", {
				objectType: objectTypeApiName,
				primaryKey,
			}),
		};
	return { objectType, hop, sourceRid };
};

const listLinkedObjects = async (
	objectTypeApiName: string,
	primaryKey: string,
	linkApiName: string,
	url: URL,
) => {
	const rawPageSize = url.searchParams.get("pageSize");
	const pageSize = rawPageSize === null ? defaultPageSize : Number(rawPageSize);
	if (!Number.isInteger(pageSize) || pageSize < 1)
		return invalid("InvalidPageSize", { pageSize: rawPageSize });
	const pageToken = url.searchParams.get("pageToken");
	if (pageToken !== null && !/^\d+$/.test(pageToken))
		return invalid("InvalidPageToken", { pageToken });
	const source = await resolveSource(objectTypeApiName, primaryKey, linkApiName);
	if ("error" in source) return source.error;
	const select = url.searchParams.getAll("select");
	const page = await pageObjectSet(
		linkedSet(source.sourceRid, source.hop),
		sortOf(url.searchParams.get("orderBy")),
		Math.min(pageSize, maxPageSize),
		pageToken,
		selectOf(select),
	);
	return json({
		data: page.objects.map((object) => v2Object(object, select)),
		nextPageToken: page.next,
	});
};

const getLinkedObject = async (
	objectTypeApiName: string,
	primaryKey: string,
	linkApiName: string,
	linkedPrimaryKey: string,
	url: URL,
) => {
	const source = await resolveSource(objectTypeApiName, primaryKey, linkApiName);
	if ("error" in source) return source.error;
	const candidates = (allObjectTypes() as ObjectTypeInfo[]).map((type) =>
		objectRid(type.id, linkedPrimaryKey),
	);
	const select = url.searchParams.getAll("select");
	const page = await pageObjectSet(
		{
			type: "intersected",
			intersected: {
				objectSets: [
					linkedSet(source.sourceRid, source.hop),
					{ type: "static", static: { objectRids: candidates } },
				],
			},
		},
		[],
		1,
		null,
		selectOf(select),
	);
	const [linked] = page.objects;
	if (!linked)
		return notFound("LinkedObjectNotFound", {
			linkType: linkApiName,
			linkedObjectPrimaryKey: linkedPrimaryKey,
		});
	return json(v2Object(linked, select));
};

export default {
	name: "ontology-v2-links",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.method !== "GET") return undefined;
		const match = route.exec(ctx.path);
		if (!match) return undefined;
		const [, , objectTypeName, rawPrimaryKey, rawLinkName, rawLinkedPrimaryKey] =
			match;
		const objectTypeApiName = decodeURIComponent(objectTypeName);
		const primaryKey = decodeURIComponent(rawPrimaryKey);
		const linkApiName = decodeURIComponent(rawLinkName);
		if (rawLinkedPrimaryKey === undefined)
			return listLinkedObjects(
				objectTypeApiName,
				primaryKey,
				linkApiName,
				ctx.url,
			);
		return getLinkedObject(
			objectTypeApiName,
			primaryKey,
			linkApiName,
			decodeURIComponent(rawLinkedPrimaryKey),
			ctx.url,
		);
	},
} satisfies Service;
