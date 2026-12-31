import { authorize, READ, WRITE } from "../lib/access";
import { resourceNotFound, invalidArgument } from "../lib/conjure";
import { getValueTypesInScope } from "../lib/value-types";
import { customInterfaceTypes } from "../lib/ontology-changes";
import { schemaOf } from "../lib/store";
import { isVirtual } from "../lib/dataset-rows";
import { json, type Service } from "../router";
import { listPublishedFunctions, getFunctionRecord } from "./function-registry";
import { allActionTypes } from "./objects-writeback";
import { allLinkTypes, allObjectTypes } from "./ontology-metadata";

type Json = Record<string, any>;

const PREFIX = "/api/v2/ontologies";
const DEFAULT_PAGE_SIZE = 500;

const ontology = {
	apiName: "fossantir",
	displayName: "fossantir",
	description: "fossantir default ontology",
	rid: "ri.ontology.main.ontology.fossantir",
};

const statusOf = (status: Json | undefined) =>
	String(status?.type ?? "active").toUpperCase();

const dataTypeOf = (type: Json | undefined): Json => {
	const kind = String(type?.type ?? "string");
	const inner = type?.[kind];
	if (kind === "geohash") return { type: "geopoint" };
	if (kind === "list" || kind === "array" || kind === "set") {
		const element = inner?.elementsType ?? inner?.subType ?? inner?.elementType;
		return { type: "array", subType: dataTypeOf(element) };
	}
	if (kind === "objectReference" || kind === "object")
		return {
			type: "object",
			objectApiName: inner?.objectTypeId ?? inner?.objectApiName,
			objectTypeApiName: inner?.objectTypeId ?? inner?.objectTypeApiName,
		};
	if (kind === "mediaReference") return { type: "mediaReference" };
	return { type: kind };
};

const pageOf = <T>(items: T[], url: URL) => {
	const rawSize = url.searchParams.get("pageSize");
	const size = rawSize === null ? DEFAULT_PAGE_SIZE : Number(rawSize);
	if (!Number.isInteger(size) || size < 1)
		return {
			error: invalidArgument("InvalidPageSize", { pageSize: rawSize }),
		};
	const token = url.searchParams.get("pageToken");
	let offset = 0;
	if (token) {
		const text = Buffer.from(token, "base64url").toString();
		const decoded = Number(text);
		if (!/^\d+$/.test(text) || !Number.isSafeInteger(decoded))
			return { error: invalidArgument("InvalidPageToken", { pageToken: token }) };
		offset = decoded;
	}
	const next = offset + size;
	return {
		data: items.slice(offset, next),
		nextPageToken:
			next < items.length ? Buffer.from(String(next)).toString("base64url") : undefined,
	};
};

const listResponse = <T>(items: T[], url: URL) => {
	const paged = pageOf(items, url);
	if (paged.error) return paged.error;
	return json({
		data: paged.data,
		...(paged.nextPageToken ? { nextPageToken: paged.nextPageToken } : {}),
	});
};

type BuiltObject = ReturnType<typeof allObjectTypes>[number];

const propertyApiNames = (object: BuiltObject) =>
	Object.fromEntries(
		Object.values(object.propertyTypes).map((property) => [
			property.rid,
			property.apiName,
		]),
	);

const objectTypeV2 = (object: BuiltObject) => {
	const names = propertyApiNames(object);
	const display = object.displayMetadata as Json;
	const icon = display.icon?.blueprint ?? {};
	return {
		apiName: object.apiName,
		displayName: display.displayName,
		status: statusOf(object.status),
		description: display.description ?? undefined,
		pluralDisplayName: display.pluralDisplayName ?? display.displayName,
		icon: { type: "blueprint", color: icon.color, name: icon.locator },
		primaryKey: names[object.primaryKeys[0]],
		properties: Object.fromEntries(
			Object.values(object.propertyTypes).map((property) => [
				property.apiName,
				{
					displayName: property.displayMetadata?.displayName,
					description: property.displayMetadata?.description ?? undefined,
					dataType: dataTypeOf(property.type),
					rid: property.rid,
					status: statusOf(property.status),
					visibility: property.displayMetadata?.visibility ?? "NORMAL",
				},
			]),
		),
		rid: object.rid,
		titleProperty: object.titlePropertyTypeRid
			? names[object.titlePropertyTypeRid]
			: undefined,
		visibility: display.visibility ?? "NORMAL",
	};
};

const findObject = (ref: string) =>
	allObjectTypes().find(
		(object) => object.apiName === ref || object.id === ref || object.rid === ref,
	);

const outgoingLinks = (object: BuiltObject) => {
	const objects = allObjectTypes();
	const nameOf = (rid: string) => objects.find((item) => item.rid === rid);
	const sides: Json[] = [];
	for (const link of allLinkTypes() as Json[]) {
		const pair = link.definition?.oneToMany;
		if (!pair) continue;
		const one = nameOf(pair.objectTypeRidOneSide);
		const many = nameOf(pair.objectTypeRidManySide);
		if (!one || !many) continue;
		const keyRid = Object.values(
			pair.oneSidePrimaryKeyToManySidePropertyMapping as Record<string, string>,
		)[0];
		const foreignKey = propertyApiNames(many)[keyRid];
		const side = (
			meta: Json,
			target: BuiltObject,
			cardinality: "ONE" | "MANY",
		) => ({
			apiName: meta.apiName,
			displayName: meta.displayMetadata?.displayName,
			status: statusOf(meta.status),
			objectTypeApiName: target.apiName,
			cardinality,
			...(cardinality === "ONE" ? { foreignKeyPropertyApiName: foreignKey } : {}),
			linkTypeRid: link.rid,
		});
		if (one.rid === object.rid)
			sides.push(side(pair.oneToManyLinkMetadata, many, "MANY"));
		if (many.rid === object.rid)
			sides.push(side(pair.manyToOneLinkMetadata, one, "ONE"));
	}
	return sides;
};

const builtinInterfaces = [
	{
		rid: "ri.ontology.main.interface.creatable-geopoint",
		apiName: "CreatableGeopoint",
		displayMetadata: { displayName: "Creatable Geopoint" },
		geometryType: "geopoint",
		objectType: "map_points",
		propertiesV3: { "ri.ontology.main.interface-property.creatable-geopoint.geometry": { interfaceDefinedPropertyType: { apiName: "geometry", displayName: "Geometry", type: { type: "geohash" } } } },
	},
	{
		rid: "ri.ontology.main.interface.creatable-geoshape",
		apiName: "CreatableGeoshape",
		displayMetadata: { displayName: "Creatable Geoshape" },
		geometryType: "geoshape",
		objectType: "map_shapes",
		propertiesV3: { "ri.ontology.main.interface-property.creatable-geoshape.geometry": { interfaceDefinedPropertyType: { apiName: "geometry", displayName: "Geometry", type: { type: "geoshape" } } } },
	},
] as const;

const interfaces = () => [...builtinInterfaces, ...customInterfaceTypes()];

const interfaceApiNames = () => {
	const found: Record<string, string> = {};
	for (const item of interfaces())
		found[item.rid as string] = item.apiName as string;
	return found;
};

const interfaceProperties = (entity: Json) => {
	const properties: Json = {};
	const sources = Object.entries((entity.propertiesV3 ?? {}) as Json);
	for (const [rid, value] of sources) {
		const shared = value?.sharedPropertyBasedPropertyType?.sharedPropertyType;
		const defined = value?.interfaceDefinedPropertyType;
		const apiName = shared?.apiName ?? defined?.apiName ?? rid.split(".").pop();
		properties[apiName] = {
			displayName: shared?.displayMetadata?.displayName ?? defined?.displayName ?? apiName,
			description: shared?.displayMetadata?.description ?? undefined,
			dataType: dataTypeOf(shared?.type ?? defined?.type),
			rid,
			required: value?.sharedPropertyBasedPropertyType?.requireImplementation !== false,
		};
	}
	return properties;
};

const geometryProperties = (object: BuiltObject, type: string) =>
	Object.values(object.propertyTypes)
		.filter((property) => dataTypeOf(property.type).type === type && schemaOf(object.datasetRid)?.fields.some((field) => field.name === property.apiName && ["GEOPOINT", "GEOHASH", "GEOSHAPE"].includes(field.type.toUpperCase())))
		.map((property) => property.apiName);

const implementsInterface = (object: BuiltObject, entity: Json) =>
	Object.hasOwn(object.allImplementedInterfacesByRid as Json, entity.rid as string) ||
	(entity.objectType === object.apiName && typeof entity.geometryType === "string" && geometryProperties(object, entity.geometryType).length > 0);

const interfaceTypeV2 = (entity: Json) => {
	const names = interfaceApiNames();
	const implementing = allObjectTypes()
		.filter((object) => implementsInterface(object, entity))
		.map((object) => object.apiName);
	const sharedProperties = Object.values(
		(entity.allPropertiesV2 ?? {}) as Record<string, Json>,
	);
	const allProperties = {
		...Object.fromEntries(
			sharedProperties.map((shared) => [
				shared.apiName,
				{
					displayName: shared.displayMetadata?.displayName ?? shared.apiName,
					description: shared.displayMetadata?.description ?? undefined,
					dataType: dataTypeOf(shared.type),
					rid: shared.rid,
					required: true,
				},
			]),
		),
		...interfaceProperties(entity),
	};
	const links = Object.fromEntries(
		((entity.links ?? []) as Json[]).map((link) => {
			const target = link.linkedEntityTypeId;
			return [
				link.metadata.apiName,
				{
					rid: link.rid,
					apiName: link.metadata.apiName,
					displayName: link.metadata.displayName,
					description: link.metadata.description || undefined,
					linkedEntityApiName:
						target.type === "interfaceType"
							? {
									type: "interfaceTypeApiName",
									apiName: names[target.interfaceType] ?? target.interfaceType,
								}
							: { type: "objectTypeApiName", apiName: target.objectType },
					cardinality: link.cardinality === "MANY" ? "MANY" : "ONE",
					required: link.required === true,
				},
			];
		}),
	);
	return {
		rid: entity.rid,
		apiName: entity.apiName,
		displayName: entity.displayMetadata?.displayName ?? entity.apiName,
		description: entity.displayMetadata?.description || undefined,
		properties: interfaceProperties(entity),
		allProperties,
		extendsInterfaces: ((entity.extendsInterfaces ?? []) as string[]).map(
			(rid) => names[rid] ?? rid,
		),
		allExtendsInterfaces: ((entity.allExtendsInterfaces ?? []) as string[]).map(
			(rid) => names[rid] ?? rid,
		),
		implementedByObjectTypes: implementing,
		links,
		allLinks: links,
	};
};

const implementations = (object: BuiltObject) => {
	const names = interfaceApiNames();
	const knownInterfaces = new Map(
		interfaces().map((item) => [item.rid as string, item as Json]),
	);
	const propertyNames = propertyApiNames(object);
	const result: Json = {};
	for (const item of object.implementsInterfaces2 as Json[]) {
		const apiName = names[item.interfaceTypeRid];
		if (!apiName) continue;
		const entity = knownInterfaces.get(item.interfaceTypeRid);
		const interfaceProps = interfaceProperties(entity ?? {});
		const byRid = Object.fromEntries(
			Object.entries(interfaceProps).map(([name, value]) => [
				(value as Json).rid,
				name,
			]),
		);
		const properties: Json = {};
		const propertiesV2: Json = {};
		for (const [interfaceRid, target] of Object.entries(item.properties as Json)) {
			const interfaceName = byRid[interfaceRid] ?? interfaceRid.split(".").pop();
			const propertyApiName = propertyNames[(target as Json).propertyTypeRid];
			if (!propertyApiName) continue;
			properties[interfaceName] = propertyApiName;
			propertiesV2[interfaceName] = { type: "localPropertyImplementation", propertyApiName };
		}
		result[apiName] = { links: {}, properties, propertiesV2 };
	}
	return result;
};

const fullMetadata = (object: BuiltObject) => {
	const names = interfaceApiNames();
	const implemented = implementations(object);
	for (const entity of builtinInterfaces) {
		if (implemented[entity.apiName] || entity.objectType !== object.apiName) continue;
		const property = geometryProperties(object, entity.geometryType).find((name) => name === "geometry");
		if (!property) continue;
		implemented[entity.apiName] = { links: {}, properties: { geometry: property }, propertiesV2: { geometry: { type: "localPropertyImplementation", propertyApiName: property } } };
	}
	const shared: Json = {};
	for (const property of Object.values(object.propertyTypes))
		if (property.sharedPropertyTypeRid && property.sharedPropertyTypeApiName)
			shared[property.sharedPropertyTypeApiName] = property.apiName;
	return {
		objectType: objectTypeV2(object),
		linkTypes: outgoingLinks(object),
		implementsInterfaces: Object.keys(implemented).filter((name) =>
			Object.values(names).includes(name),
		),
		implementsInterfaces2: implemented,
		sharedPropertyTypeMapping: shared,
	};
};

const actionOperations = (action: Json) => {
	const builtin = String(action.metadata.rid).match(
		/^ri\.actions\.main\.action-type\.(create|modify|delete)-(.+)$/,
	);
	if (builtin)
		return [{ type: `${builtin[1]}Object`, objectTypeApiName: builtin[2] }];
	const rules = (action.actionTypeLogic?.logic?.rules ?? []) as Json[];
	return rules.flatMap((rule) => {
		const inner = rule[rule.type] ?? {};
		const objectTypeApiName =
			inner.objectTypeId ?? inner.objectTypeApiName ?? inner.objectType;
		if (!objectTypeApiName) return [];
		const kind = String(rule.type).toLowerCase();
		const type = kind.includes("delete")
			? "deleteObject"
			: kind.includes("create") || kind.includes("add")
				? "createObject"
				: "modifyObject";
		return [{ type, objectTypeApiName: String(objectTypeApiName) }];
	});
};

const actionTypeV2 = (action: Json) => {
	const metadata = action.metadata as Json;
	const ordering = (metadata.parameterOrdering ?? []) as string[];
	const all = Object.values((metadata.parameters ?? {}) as Record<string, Json>);
	const sorted = [
		...ordering
			.map((rid) => all.find((parameter) => parameter.rid === rid || parameter.id === rid))
			.filter((parameter): parameter is Json => Boolean(parameter)),
		...all.filter(
			(parameter) =>
				!ordering.includes(parameter.rid) && !ordering.includes(parameter.id),
		),
	];
	const builtin = String(metadata.rid).match(
		/^ri\.actions\.main\.action-type\.(?:create|modify|delete)-(.+)$/,
	);
	const target = builtin
		? allObjectTypes().find((object) => object.apiName === builtin[1])
		: undefined;
	const propertyType = (id: string) =>
		Object.values(target?.propertyTypes ?? {}).find(
			(property) => property.apiName === id,
		)?.type;
	return {
		apiName: metadata.apiName,
		description: metadata.displayMetadata?.description || undefined,
		displayName: metadata.displayMetadata?.displayName,
		status: statusOf(metadata.status),
		parameters: Object.fromEntries(
			sorted.map((parameter) => [
				parameter.id,
				{
					description: parameter.displayMetadata?.description || undefined,
					displayName: parameter.displayMetadata?.displayName,
					dataType: dataTypeOf(
						parameter.id === "objectRid"
							? parameter.type
							: (propertyType(parameter.id) ?? parameter.type),
					),
					required:
						parameter.required === true &&
						!(builtin?.[0].includes(".modify-") && parameter.id !== "objectRid"),
				},
			]),
		),
		rid: metadata.rid,
		operations: actionOperations(action),
		propertyParameters: builtin
			? Object.fromEntries(all.filter((parameter) => parameter.id !== "objectRid").map((parameter) => [parameter.id, parameter.id]))
			: Object.assign({}, ...((action.actionTypeLogic?.logic?.rules ?? []) as Json[]).map((rule) => Object.fromEntries(Object.entries((rule[rule.type]?.propertyValues ?? {}) as Json).flatMap(([property, ref]) => ref?.parameterId ? [[property, ref.parameterId]] : [])))),
		objectParameter: builtin ? all.find((parameter) => parameter.id === "objectRid")?.id : (action.actionTypeLogic?.logic?.rules ?? []).map((rule: Json) => rule[rule.type]?.objectToModify).find(Boolean),
	};
};

const camel = (text: string) => {
	const words = text.split(/[^a-zA-Z0-9]+/).filter(Boolean);
	return words
		.map((word, index) =>
			index === 0
				? word.charAt(0).toLowerCase() + word.slice(1)
				: word.charAt(0).toUpperCase() + word.slice(1),
		)
		.join("");
};

export const queryApiNameOf = (found: {
	apiName?: string;
	displayName: string;
}) => found.apiName ?? camel(found.displayName);

const queryTypes = () =>
	listPublishedFunctions()
		.filter((found) => found.visibility === "VISIBLE" && found.versions.length)
		.map((found) => {
			const record = getFunctionRecord(found.rid);
			const latest = found.versions[0];
			return {
				apiName: queryApiNameOf(found),
				description: record?.description || undefined,
				displayName: found.displayName,
				parameters: Object.fromEntries(
					latest.rawInputs.map((input) => [
						String(input.name),
						{
							dataType:
								input.required === true
									? dataTypeOf(input.dataType as Json)
									: {
											type: "union",
											unionTypes: [dataTypeOf(input.dataType as Json), { type: "null" }],
										},
							required: input.required === true,
						},
					]),
				),
				output: dataTypeOf(
					(latest.output ??
						record?.sources?.[latest.version]?.output ?? {
							type: "string",
						}) as Json,
				),
				rid: found.rid,
				version: latest.version,
			};
		});

const valueTypes = () => {
	const found: Json[] = [];
	let pageToken: string | undefined;
	do {
		const result = getValueTypesInScope({ pageSize: 1000, pageToken });
		for (const { metadata, valueType } of result.valueTypes)
			found.push({
				apiName: metadata.apiName,
				rid: metadata.rid,
				status: statusOf(metadata.status),
				displayName: metadata.displayMetadata.displayName,
				description: metadata.displayMetadata.description || undefined,
				version: metadata.semanticVersion,
				baseType: valueType.baseType,
				constraints: valueType.constraints,
				exampleValues: valueType.exampleValues,
			});
		pageToken = result.nextPageToken ?? undefined;
	} while (pageToken);
	return found;
};

const ontologyNotFound = (ref: string) =>
	resourceNotFound("OntologyNotFound", { ontology: ref });

const objectNotFound = (ref: string) =>
	resourceNotFound("ObjectTypeNotFound", { objectType: ref });

const matchesRef = (item: Json, ref: string) =>
	item.apiName === ref || item.rid === ref;

type MetadataRequest = {
	objectTypes?: string[];
	linkTypes?: string[];
	actionTypes?: string[];
	queryTypes?: string[];
	interfaceTypes?: string[];
};

const accessibleObjects = async () => {
	const objects = allObjectTypes();
	const allowed = await Promise.all(objects.map((object) => authorize(object.rid, READ)));
	return objects.filter((_, index) => allowed[index].allowed);
};

const accessibleActions = async (writableOnly = false) => {
	const actions = allActionTypes().map(actionTypeV2);
	if (!writableOnly) return actions;
	const allowed = await Promise.all(actions.map(async (action) => {
		if (!action.operations.length || !(await authorize(action.rid, WRITE)).allowed) return false;
		for (const operation of action.operations) {
			const object = findObject(operation.objectTypeApiName);
			if (!object || isVirtual(object.datasetRid) || !(await authorize(object.rid, READ)).allowed || !(await authorize(object.rid, WRITE)).allowed) return false;
		}
		return true;
	}));
	return actions.filter((_, index) => allowed[index]);
};

const ontologyMetadata = async (request?: MetadataRequest, writableOnly = false) => {
	const wanted = (list: string[] | undefined, name: string) =>
		!request || (list ?? []).includes(name);
	const objects = (writableOnly ? await accessibleObjects() : allObjectTypes())
		.filter((object) => wanted(request?.objectTypes, object.apiName))
		.map(fullMetadata);
	const loaded = new Set(objects.map((entry) => entry.objectType.apiName));
	const actions = (await accessibleActions(writableOnly))
		.filter((action) => wanted(request?.actionTypes, action.apiName));
	const queries = queryTypes().flatMap((query): [string, Json][] => {
		if (!request) return [[`${query.apiName}:${query.version}`, query]];
		const asked = (request.queryTypes ?? []).find(
			(name) => name === query.apiName || name === `${query.apiName}:${query.version}`,
		);
		return asked ? [[asked, query]] : [];
	});
	return {
		ontology,
		objectTypes: Object.fromEntries(
			objects.map((entry) => [
				entry.objectType.apiName,
				request
					? {
							...entry,
							linkTypes: entry.linkTypes.filter(
								(link: Json) =>
									(request.linkTypes ?? []).includes(link.apiName) &&
									loaded.has(link.objectTypeApiName),
							),
						}
					: entry,
			]),
		),
		actionTypes: Object.fromEntries(actions.map((action) => [action.apiName, action])),
		actionTypesFullMetadata: Object.fromEntries(
			actions.map((action) => [action.apiName, { actionType: action, fullLogicRules: [] }]),
		),
		queryTypes: Object.fromEntries(queries),
		interfaceTypes: Object.fromEntries(
			interfaces()
				.map(interfaceTypeV2)
				.filter((item) => wanted(request?.interfaceTypes, item.apiName))
				.map((item) => [item.apiName, item]),
		),
		sharedPropertyTypes: {},
		valueTypes: request
			? {}
			: Object.fromEntries(valueTypes().map((item) => [item.apiName, item])),
	};
};

const svc: Service = {
	name: "ontology-v2-metadata",
	prefix: PREFIX,
	handle: async ({ path, method, url, body }) => {
		const metadataMatch = path
			.slice(PREFIX.length)
			.match(/^\/([^/]+)\/(metadata|fullMetadata)$/);
		if (metadataMatch) {
			const ref = decodeURIComponent(metadataMatch[1]);
			const post = metadataMatch[2] === "metadata";
			if (method !== (post ? "POST" : "GET")) return undefined;
			if (![ontology.apiName, ontology.rid].includes(ref)) return ontologyNotFound(ref);
			if (!post) return json(await ontologyMetadata(undefined, url.searchParams.get("gaiaDiscovery") === "true"));
			const request = ((await body()) ?? {}) as MetadataRequest;
			return json(await ontologyMetadata(request));
		}
		if (method !== "GET") return undefined;
		const segments = path
			.slice(PREFIX.length)
			.split("/")
			.filter(Boolean)
			.map(decodeURIComponent);

		if (segments.length === 0) return json({ data: [ontology] });

		const [ontologyRef, section, ref, sub, subRef] = segments;
		if (![ontology.apiName, ontology.rid].includes(ontologyRef)) {
			const known =
				segments.length === 1 ||
				[
					"objectTypes",
					"actionTypes",
					"queryTypes",
					"interfaceTypes",
					"valueTypes",
				].includes(section);
			return known ? ontologyNotFound(ontologyRef) : undefined;
		}

		if (segments.length === 1) return json(ontology);

		const collection = (items: Json[], notFound: (ref: string) => Response) => {
			if (segments.length === 2) return listResponse(items, url);
			if (segments.length !== 3) return undefined;
			const found = items.find((item) => matchesRef(item, ref));
			return found ? json(found) : notFound(ref);
		};

		if (section === "objectTypes") {
			if (segments.length === 2)
				return listResponse(allObjectTypes().map(objectTypeV2), url);
			const object = findObject(ref);
			if (segments.length === 3)
				return object ? json(objectTypeV2(object)) : objectNotFound(ref);
			if (sub === "fullMetadata" && segments.length === 4)
				return object ? json(fullMetadata(object)) : objectNotFound(ref);
			if (sub === "outgoingLinkTypes" && segments.length >= 4) {
				if (!object) return objectNotFound(ref);
				const links = outgoingLinks(object);
				if (segments.length === 4) return listResponse(links, url);
				if (segments.length !== 5) return undefined;
				const link = links.find((item) => item.apiName === subRef);
				return link
					? json(link)
					: resourceNotFound("LinkTypeNotFound", {
							objectType: object.apiName,
							linkType: subRef,
						});
			}
			return undefined;
		}

		if (section === "actionTypes")
			return collection(allActionTypes().map(actionTypeV2), (name) =>
				resourceNotFound("ActionTypeNotFound", { actionType: name }),
			);

		if (section === "queryTypes")
			return collection(queryTypes(), (name) =>
				resourceNotFound("QueryTypeNotFound", { queryType: name }),
			);

		if (section === "interfaceTypes")
			return collection(interfaces().map(interfaceTypeV2), (name) =>
				resourceNotFound("InterfaceTypeNotFound", { interfaceType: name }),
			);

		if (section === "valueTypes")
			return collection(valueTypes(), (name) =>
				resourceNotFound("ValueTypeNotFound", { valueType: name }),
			);

		return undefined;
	},
};

export default svc;
