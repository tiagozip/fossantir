import { randomUUID } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { currentUser } from "./current-user";
import { assertOntologyEdit } from "./ontology-registry";
import {
	flush,
	type Field,
	type LinkTypeDef,
	linkTypeDefs,
	type ObjectDatasource,
	type ObjectTypeDef,
	objectTypeDefs,
	resources,
	schemaOf,
} from "./store";

type Json = Record<string, any>;
type Change = "CREATED" | "UPDATED" | "DELETED";
type Diff = {
	affectedObjectTypes: Record<string, Change>;
	affectedLinkTypes: Record<string, Change>;
	affectedActionTypes: Record<string, Change>;
	affectedInterfaceTypes: Record<string, Change>;
	affectedSharedPropertyTypes: Record<string, Change>;
	affectedTypeGroups: Record<string, Change>;
};
export type ObjectTypeEdit = {
	displayMetadata?: Json;
	status?: Json;
	properties: Record<
		string,
		{ displayMetadata?: Json; status?: Json; typeClasses?: Json[] }
	>;
	implementsInterfaces?: Json[];
};
export type OntologyBranch = {
	rid: string;
	displayName: string;
	description: string | null;
	parentBranchRid: string;
	baseVersion: number;
	createdAt: string;
	createdBy: string;
	locked: boolean;
	status: "active" | "merged" | "discarded";
	datasourceBranchId: string | null;
	globalBranchRid: string | null;
	organizationMarkings: string[];
	branchMarkings: string[];
	requests: Json[];
	diff: Diff;
	changeProposalTaskRid: string | null;
};
export type InterfaceLinkImplementation = {
	linkTypeRid: string;
	startingFromLinkTypeSide: Json | null;
};
export type ObjectTraits = {
	interfaces: {
		interfaceTypeRid: string;
		properties: Record<string, string>;
		links?: Record<string, InterfaceLinkImplementation[]>;
	}[];
	typeGroups: string[];
	sharedProperties: Record<string, string>;
};
type State = {
	version: number;
	objectTraits: Record<string, ObjectTraits>;
	branches: Record<string, OntologyBranch>;
	objectTypes: Record<string, ObjectTypeEdit>;
	objectTypeIds: Record<string, string>;
	columnMappings: Record<string, Record<string, string>>;
	deletedObjectTypes: string[];
	actionTypes: Record<string, Json>;
	sharedPropertyTypes: Record<string, Json>;
	interfaceTypes: Record<string, Json>;
	typeGroups: Record<string, Json>;
	diffs: Record<string, Diff>;
	versionAttributions: Record<string, { author: string; lastUpdatedAt: string }>;
	schemaMigrations: Record<string, Record<string, Json[]>>;
};

const stored = await kvGet<State>("fossantir", "ontology-changes");
const state: State = {
	version: stored?.version ?? 1,
	objectTraits: stored?.objectTraits ?? {},
	branches: stored?.branches ?? {},
	objectTypes: stored?.objectTypes ?? {},
	objectTypeIds: stored?.objectTypeIds ?? {},
	columnMappings: stored?.columnMappings ?? {},
	deletedObjectTypes: stored?.deletedObjectTypes ?? [],
	actionTypes: stored?.actionTypes ?? {},
	sharedPropertyTypes: stored?.sharedPropertyTypes ?? {},
	interfaceTypes: stored?.interfaceTypes ?? {},
	typeGroups: stored?.typeGroups ?? {},
	diffs: stored?.diffs ?? {},
	versionAttributions: stored?.versionAttributions ?? {},
	schemaMigrations: stored?.schemaMigrations ?? {},
};

export const versionRid = (version = state.version) =>
	`ri.ontology.main.ontology-version.fossantir-${version}`;

export const objectTypeEdit = (id: string): ObjectTypeEdit | undefined =>
	state.objectTypes[id];

const objectTypeRidPrefix = "ri.ontology.main.object-type.";

export const canonicalObjectTypeId = (id: string) => {
	const bare = id.startsWith(objectTypeRidPrefix)
		? id.slice(objectTypeRidPrefix.length)
		: id;
	return state.objectTypeIds[bare] ?? bare;
};

export const isObjectTypeDeleted = (id: string) =>
	state.deletedObjectTypes.includes(id);

export const customActionTypes = () => Object.values(state.actionTypes);
const hydrateShared = (entity: Json) => ({
	typeClasses: [],
	status: { type: "active", active: {} },
	dataConstraints: {
		nullabilityV2: { noEmptyValues: false, noNullValues: false },
		propertyTypeConstraints: [],
	},
	...entity,
	displayMetadata: {
		displayName: entity.apiName ?? entity.id,
		description: null,
		visibility: "NORMAL",
		...(entity.displayMetadata ?? {}),
	},
});

const hydrateTypeGroup = (entity: Json) => ({
	...entity,
	displayMetadata: {
		displayName: entity.apiName ?? entity.id,
		iconColors: {},
		...(entity.displayMetadata ?? {}),
	},
});

export const customSharedPropertyTypes = () =>
	Object.values(state.sharedPropertyTypes).map(hydrateShared);
export const customTypeGroups = () =>
	Object.values(state.typeGroups).map(hydrateTypeGroup);
export const objectTraits = (id: string): ObjectTraits | undefined =>
	state.objectTraits[id];

const interfacePropertyRid = (interfaceRid: string, key: string) =>
	key.startsWith("ri.")
		? key
		: `${interfaceRid.replace(".interface.", ".interface-property.")}.${key}`;

const refKey = (ref: unknown): string | undefined => {
	if (typeof ref === "string") return ref;
	const value = ref as Json | undefined;
	const key = value?.rid ?? value?.idInRequest ?? value?.id;
	return key === undefined ? undefined : String(key);
};

const hydrateProperty = (entry: Json) => {
	const inner = entry?.sharedPropertyBasedPropertyType;
	if (entry?.type !== "sharedPropertyBasedPropertyType" || !inner) return entry;
	const rid = inner.sharedPropertyTypeRid ?? inner.sharedPropertyType?.rid;
	return {
		...entry,
		sharedPropertyBasedPropertyType: {
			requireImplementation: inner.requireImplementation !== false,
			sharedPropertyType: state.sharedPropertyTypes[rid]
				? hydrateShared(state.sharedPropertyTypes[rid])
				: { rid },
		},
	};
};

export const interfaceAncestors = (rid: string) => ancestorsOf(rid);

const ancestorsOf = (rid: string, seen = new Set<string>()): string[] => {
	for (const parent of state.interfaceTypes[rid]?.extendsInterfaces ?? []) {
		if (seen.has(parent)) continue;
		seen.add(parent);
		ancestorsOf(parent, seen);
	}
	return [...seen];
};

const hydrateInterface = (entity: Json) => {
	const own: Json = Object.fromEntries(
		Object.entries((entity.propertiesV3 ?? {}) as Json).map(([key, value]) => [
			key,
			hydrateProperty(value),
		]),
	);
	const ancestors = ancestorsOf(entity.rid);
	const all: Json = {};
	for (const rid of [...ancestors, entity.rid]) {
		const properties =
			rid === entity.rid ? own : (state.interfaceTypes[rid]?.propertiesV3 ?? {});
		for (const value of Object.values(properties as Json)) {
			const hydrated = hydrateProperty(value);
			const shared = hydrated?.sharedPropertyBasedPropertyType?.sharedPropertyType;
			if (shared?.rid) all[shared.rid] = shared;
		}
	}
	const allLinks = [...ancestors, entity.rid].flatMap((rid) =>
		rid === entity.rid
			? ((entity.links ?? []) as Json[])
			: ((state.interfaceTypes[rid]?.links ?? []) as Json[]),
	);
	return {
		links: [],
		actionTypeConstraints: [],
		searchable: true,
		schemaMigrationsEnabled: false,
		extendsInterfaces: [],
		status: { type: "active", active: {} },
		...entity,
		displayMetadata: {
			displayName: entity.apiName ?? entity.id,
			description: "",
			...(entity.displayMetadata ?? {}),
		},
		propertiesV3: own,
		allPropertiesV2: all,
		allExtendsInterfaces: ancestors,
		allLinks,
		allActionTypeConstraints: [],
	};
};

export const customInterfaceTypes = () =>
	Object.values(state.interfaceTypes).map(hydrateInterface);

export const objectTypesByInterface = () => {
	const found: Record<string, string[]> = {};
	for (const [id, traits] of Object.entries(state.objectTraits))
		for (const item of traits.interfaces)
			for (const rid of [item.interfaceTypeRid, ...ancestorsOf(item.interfaceTypeRid)])
				{
					found[rid] ??= [];
					found[rid].push(`ri.ontology.main.object-type.${id}`);
				}
	return found;
};

export const interfaceLinkOf = (linkRid: string) => {
	for (const entity of Object.values(state.interfaceTypes))
		for (const link of (entity.links ?? []) as Json[])
			if (link.rid === linkRid)
				return { interfaceTypeRid: String(entity.rid), link };
	return undefined;
};

export const interfaceLinkImplementations = (
	objectTypeId: string,
	linkRid: string,
): InterfaceLinkImplementation[] =>
	(state.objectTraits[objectTypeId]?.interfaces ?? []).flatMap(
		(item) => item.links?.[linkRid] ?? [],
	);

export const objectTypesBySharedProperty = () => {
	const found: Record<string, string[]> = {};
	for (const [id, traits] of Object.entries(state.objectTraits))
		for (const rid of Object.values(traits.sharedProperties))
			{
				found[rid] ??= [];
				found[rid].push(`ri.ontology.main.object-type.${id}`);
			}
	return found;
};

export const objectTypesByTypeGroup = () => {
	const found: Record<string, string[]> = {};
	for (const [id, traits] of Object.entries(state.objectTraits))
		for (const rid of traits.typeGroups)
			{
				found[rid] ??= [];
				found[rid].push(`ri.ontology.main.object-type.${id}`);
			}
	return found;
};

const idFromRid = (rid: string) => rid.slice(rid.lastIndexOf(".") + 1);

const propertyName = (objectTypeId: string, ref: string) => {
	const resource = resources.find(
		(item) => item.type === "dataset" && item.name === objectTypeId,
	);
	const fields = resource ? (schemaOf(resource.rid)?.fields ?? []) : [];
	const candidate = ref.startsWith("ri.") ? idFromRid(ref) : ref;
	return fields.find((field) => field.name === candidate)?.name ?? candidate;
};

const linkSide = (side: Json | undefined) => ({
	apiName: side?.apiName ?? "",
	displayName: side?.displayMetadata?.displayName ?? side?.apiName ?? "",
	pluralDisplayName:
		side?.displayMetadata?.pluralDisplayName ?? side?.apiName ?? "",
});

const toLinkDef = (
	linkTypeId: string,
	definition: Json | undefined,
	status: Json | undefined,
	existing?: LinkTypeDef,
): LinkTypeDef | undefined => {
	const sides = definition?.oneToMany;
	if (!sides) return undefined;
	const oneId = String(sides.objectTypeIdOneSide ?? "");
	const manyId = String(sides.objectTypeIdManySide ?? "");
	const [oneKey, manyKey] = Object.entries(
		(sides.oneSidePrimaryKeyToManySidePropertyMapping ?? {}) as Json,
	)[0] ?? ["", ""];
	if (!oneId || !manyId || !oneKey || !manyKey) return undefined;
	const forward = linkSide(sides.oneToManyLinkMetadata);
	const backward = linkSide(sides.manyToOneLinkMetadata);
	const classes = (side: Json | undefined) =>
		Array.isArray(side?.typeClasses) && side.typeClasses.length
			? JSON.stringify(side.typeClasses)
			: undefined;
	const manyClasses = classes(sides.oneToManyLinkMetadata);
	const oneClasses = classes(sides.manyToOneLinkMetadata);
	return {
		id: linkTypeId,
		rid: existing?.rid ?? `ri.ontology.main.link-type.${linkTypeId}`,
		fromObjectType: oneId,
		fromKey: propertyName(oneId, String(oneKey)),
		toObjectType: manyId,
		toKey: propertyName(manyId, String(manyKey)),
		cardinality: sides.cardinalityHint ?? "ONE_TO_MANY",
		metadata: {
			manyApiName: forward.apiName,
			manyDisplayName: forward.displayName,
			manyPluralDisplayName: forward.pluralDisplayName,
			oneApiName: backward.apiName,
			oneDisplayName: backward.displayName,
			onePluralDisplayName: backward.pluralDisplayName,
			...(manyClasses ? { manyTypeClasses: manyClasses } : {}),
			...(oneClasses ? { oneTypeClasses: oneClasses } : {}),
			status: status?.type ?? "experimental",
		},
	};
};

const toActionDef = (rid: string, request: Json) => {
	const apiName = String(request.apiName ?? rid);
	const rules = ((request.logic?.rules ?? []) as Json[]).map((rule) => {
		const inner = rule[rule.type] ?? {};
		if (inner.logicRuleIdentifier?.type !== "logicRuleIdInRequest") return rule;
		return {
			...rule,
			[rule.type]: {
				...inner,
				logicRuleIdentifier: {
					type: "rid",
					rid: `ri.actions.main.logic-rule.${randomUUID()}`,
				},
			},
		};
	});
	const parameterValidations: Record<string, Json> = {};
	const parameters = Object.fromEntries(
		Object.entries((request.parameters ?? {}) as Json).map(
			([id, { validation, ...parameter }]) => {
				parameterValidations[id] = {
					conditionalOverrides: [],
					structFieldValidations: {},
					...(validation ?? {}),
				};
				return [
					id,
					{
						...parameter,
						id,
						rid: `ri.actions.main.parameter.${apiName}.${id}`,
					},
				];
			},
		),
	);
	return {
		metadata: {
			rid,
			apiName,
			version: "0.0.1",
			status: request.status ?? { type: "experimental", experimental: {} },
			displayMetadata: request.displayMetadata ?? {
				displayName: apiName,
				description: "",
				typeClasses: [],
				icon: null,
			},
			parameters,
			parameterOrdering: request.parameterOrdering ?? Object.keys(parameters),
			sections: request.sections ?? {},
			formContentOrdering: request.formContentOrdering ?? [],
			submissionConfiguration: {},
			notificationSettings: request.notificationSettings,
			branchSettings: request.branchSettings,
			scenarioSettings: request.scenarioSettings,
			isolationSettings: request.isolationSettings,
			typeGroups: request.typeGroups ?? [],
		},
		actionTypeLogic: {
			logic: { rules },
			effects: {},
			notifications: request.notifications ?? [],
			...(request.webhooks ? { webhooks: request.webhooks } : {}),
			...(request.revert ? { revert: request.revert } : {}),
			validation: {
				actionTypeLevelValidation: {
					rules: request.validations ?? {},
					ordering: request.validationsOrdering ?? [],
				},
				parameterValidations,
				sectionValidations: {},
			},
		},
	};
};

const toObjectTypeEdit = (
	spec: Json,
	columnOf: (propertyId: string) => string = (id) => id,
): ObjectTypeEdit => ({
	displayMetadata: spec?.displayMetadata,
	status: spec?.status,
	properties: Object.fromEntries(
		Object.entries((spec?.propertyTypes ?? {}) as Json).map(
			([key, property]) => [
				columnOf(String(property?.id ?? idFromRid(key))),
				{
					displayMetadata: property?.displayMetadata,
					status: property?.status,
					typeClasses: Array.isArray(property?.typeClasses)
						? property.typeClasses
						: undefined,
				},
			],
		),
	),
	implementsInterfaces: spec?.implementsInterfaces2 ?? spec?.implementsInterfaces,
});

const displayNameOf = (spec: Json, fallback: string) =>
	spec.displayMetadata?.displayName ?? spec.displayName ?? fallback;

const datasetRidByName = (name: string) =>
	resources.find((item) => item.type === "dataset" && item.name === name)?.rid;

const conjureTypeToFieldType = (type: Json | undefined) => {
	const kind = String(type?.type ?? type ?? "string").toLowerCase();
	if (kind === "integer") return "INTEGER";
	if (kind === "long") return "LONG";
	if (kind === "double") return "DOUBLE";
	if (kind === "float") return "FLOAT";
	if (kind === "boolean") return "BOOLEAN";
	if (kind === "date") return "DATE";
	if (kind === "timestamp") return "TIMESTAMP";
	if (kind === "geohash") return "GEOHASH";
	if (kind === "geoshape") return "GEOSHAPE";
	return "STRING";
};

const valueTypeRidOf = (property: Json) =>
	property?.valueType?.rid ??
	property?.valueTypeRid ??
	property?.type?.valueType?.rid ??
	property?.type?.valueTypeRid ??
	property?.type?.referenced?.valueTypeRid ??
	property?.type?.referenced?.rid;

const fieldFromProperty = (
	[key, property]: [string, any],
	columnOf: (propertyId: string) => string,
): Field => ({
	name: columnOf(String(property?.id ?? idFromRid(key))),
	type: conjureTypeToFieldType(property?.type),
	nullable:
		property?.dataConstraints?.nullabilityV2?.noNullValues === true
			? false
			: property?.nullable !== false,
	valueTypeRid: valueTypeRidOf(property) ?? null,
});

type DatasourceBinding = {
	datasetRid?: string;
	mapping: Record<string, string>;
	datasources: ObjectDatasource[];
};

const datasetDefinitionKeys = [
	"dataset",
	"datasetV2",
	"datasetV3",
	"stream",
	"streamV2",
	"streamV3",
];

const bindingFromDatasources = (entries: Json[] | undefined, previous: ObjectDatasource[] = []): DatasourceBinding => {
	const binding: DatasourceBinding = { mapping: {}, datasources: [...previous] };
	for (const entry of entries ?? []) {
		if (entry?.type === "delete") {
			binding.datasources = binding.datasources.filter((source) => source.rid !== (entry.delete?.datasourceRid ?? entry.delete?.rid));
			continue;
		}
		const definition = (entry?.create ?? entry?.update)
			?.objectTypeDatasourceDefinition as Json | undefined;
		const key = datasetDefinitionKeys.find((name) => definition?.[name]);
		const source = key ? definition?.[key] : undefined;
		if (!source) continue;
		const datasetRid = source.datasetRid ?? source.streamLocator?.datasetRid;
		if (!datasetRid) continue;
		const propertyMapping: Record<string, string> = {};
		for (const [property, target] of Object.entries((source.propertyMapping ?? {}) as Json)) {
			const column = typeof target === "string" ? target : target?.column;
			if (typeof column !== "string") continue;
			const name = idFromRid(property);
			propertyMapping[name] = column;
		}
		const next = {
			rid: String(entry.update?.rid ?? `ri.ontology.main.datasource.${crypto.randomUUID()}`),
			datasetRid: String(datasetRid),
			branchId: String(source.branchId ?? "master"),
			propertyMapping,
		};
		const index = binding.datasources.findIndex((source) => source.rid === next.rid || (source.datasetRid === next.datasetRid && source.branchId === next.branchId));
		if (index < 0) binding.datasources.push(next);
		else binding.datasources[index] = next;
	}
	binding.datasetRid = binding.datasources[0]?.datasetRid;
	for (const source of binding.datasources)
		for (const [name, column] of Object.entries(source.propertyMapping))
			binding.mapping[name] = binding.datasources.length > 1 ? name : column;
	return binding;
};

const toObjectDef = (
	id: string,
	spec: Json | undefined,
	existing: ObjectTypeDef | undefined,
	columnOf: (propertyId: string) => string,
	binding: DatasourceBinding,
): ObjectTypeDef | undefined => {
	if (!spec || !id) return undefined;
	const objectType = spec.objectType ?? spec;
	const properties = Object.entries(objectType.propertyTypes ?? {}).map(
		(entry) => fieldFromProperty(entry, columnOf),
	);
	const datasetRid =
		binding.datasetRid ??
		existing?.datasetRid ??
		String(
			objectType.datasetRid ?? datasetRidByName(id) ?? `ri.foundry.main.dataset.${id}`,
		);
	const schemaFields = schemaOf(datasetRid)?.fields ?? [];
	const primaryRef =
		objectType.primaryKeys?.[0] ??
		objectType.primaryKeyPropertyTypeRid ??
		objectType.primaryKey;
	const primaryKey = primaryRef
		? columnOf(idFromRid(String(primaryRef)))
		: (existing?.primaryKey ?? properties[0]?.name ?? schemaFields[0]?.name ?? "id");
	const titleRef =
		objectType.titlePropertyTypeId ??
		objectType.titlePropertyTypeRid ??
		objectType.titleProperty;
	return {
		id,
		rid: existing?.rid ?? `${objectTypeRidPrefix}${id}`,
		datasetRid,
		primaryKey,
		titleProperty: titleRef
			? columnOf(idFromRid(String(titleRef)))
			: (existing?.titleProperty ?? null),
		displayName: displayNameOf(objectType, id),
		pluralDisplayName:
			objectType.displayMetadata?.pluralDisplayName ??
			objectType.pluralDisplayName ??
			`${displayNameOf(objectType, id)}s`,
		properties: properties.length ? properties : (existing?.properties ?? []),
		datasources: binding.datasources,
	};
};

const storedEntity = (
	kind: string,
	ridPrefix: string,
	clientId: string,
	spec: Json,
	existing?: Json,
) => {
	const entity = { ...existing, ...(spec?.[kind] ?? spec) };
	const id = String(
		entity?.apiName ?? entity?.id ?? idFromRid(existing?.rid ?? clientId),
	);
	const rid = String(existing?.rid ?? entity?.rid ?? `${ridPrefix}.${id}`);
	return {
		...entity,
		rid,
		id,
		apiName: entity?.apiName ?? id,
		displayMetadata: entity?.displayMetadata ?? {
			displayName: displayNameOf(entity ?? {}, id),
			description: null,
			visibility: "NORMAL",
		},
		status: entity?.status ?? { type: "active", active: {} },
	};
};

const emptyDiff = (): Diff => ({
	affectedObjectTypes: {},
	affectedLinkTypes: {},
	affectedActionTypes: {},
	affectedInterfaceTypes: {},
	affectedSharedPropertyTypes: {},
	affectedTypeGroups: {},
});

const flatChanges = (request: Json, plural: string, one: string) => {
	const out: Json = { ...((request[plural] ?? {}) as Json) };
	for (const suffix of ["ToCreate", "ToCreateInPackage", "ToCreateInProject"])
		for (const [id, spec] of Object.entries(
			(request[`${plural}${suffix}`] ?? {}) as Json,
		))
			out[id] = { type: "create", create: { [one]: spec?.[one] ?? spec } };
	for (const [rid, spec] of Object.entries(
		(request[`${plural}ToUpdate`] ?? {}) as Json,
	))
		out[rid] = {
			type: "update",
			update: { rid, [one]: { ...(spec?.[one] ?? spec), rid } },
		};
	for (const rid of (request[`${plural}ToDelete`] ?? []) as string[])
		out[rid] = { type: "delete", rid };
	return out;
};

const normalizeInterface = (
	entity: Json,
	resolve: (ref: unknown, kind: "shared" | "interface") => string | undefined,
	linkIds: Record<string, string>,
) => {
	const raw = entity.propertiesV3;
	const list: Json[] = Array.isArray(raw)
		? raw
		: Object.entries((raw ?? {}) as Json).map(([key, value]) => ({
				...value,
				interfacePropertyTypeRidOrIdInRequest: key,
			}));
	const properties: Json = {};
	for (const item of list) {
		const key = refKey(item.interfacePropertyTypeRidOrIdInRequest) ?? "";
		const rid = interfacePropertyRid(entity.rid, key);
		const modification = item.interfacePropertyTypeModification ?? item;
		if (modification.type === "sharedPropertyBasedPropertyType") {
			const inner = modification.sharedPropertyBasedPropertyType ?? {};
			const shared = resolve(
				inner.sharedPropertyTypeRidOrIdInRequest ??
					inner.sharedPropertyTypeRid ??
					inner.sharedPropertyType?.rid,
				"shared",
			);
			if (!shared) continue;
			properties[rid] = {
				type: "sharedPropertyBasedPropertyType",
				sharedPropertyBasedPropertyType: {
					sharedPropertyTypeRid: shared,
					requireImplementation: inner.requireImplementation !== false,
				},
			};
			continue;
		}
		if (modification.type === "interfaceDefinedPropertyType") {
			properties[rid] = {
				type: "interfaceDefinedPropertyType",
				interfaceDefinedPropertyType: {
					...modification.interfaceDefinedPropertyType,
					rid,
				},
			};
			continue;
		}
		properties[rid] = modification;
	}
	const extendsInterfaces = ((entity.extendsInterfaces ?? []) as unknown[])
		.map((ref) => resolve(ref, "interface"))
		.filter((rid): rid is string => Boolean(rid));
	const links = ((entity.links ?? []) as Json[]).flatMap((link) => {
		const metadata = link.metadata ?? link.outgoingLinkMetadata ?? {};
		const key = refKey(link.id) ?? link.rid ?? metadata.apiName;
		if (!key) return [];
		const rid = String(key).startsWith("ri.")
			? String(key)
			: `${String(entity.rid).replace(".interface.", ".interface-link-type.")}.${metadata.apiName || key}`;
		linkIds[String(key)] = rid;
		const target = link.linkedEntityTypeRidOrIdInRequest ?? link.linkedEntityTypeId;
		const value = target?.[target?.type];
		const linkedEntityTypeId =
			target?.type === "interfaceType"
				? {
						type: "interfaceType",
						interfaceType: resolve(value, "interface") ?? refKey(value),
					}
				: target?.type === "objectType"
					? { type: "objectType", objectType: refKey(value) ?? value }
					: undefined;
		if (!linkedEntityTypeId) return [];
		return [
			{
				rid,
				metadata: {
					apiName: metadata.apiName ?? idFromRid(rid),
					displayName: metadata.displayName ?? metadata.apiName ?? "",
					description: metadata.description ?? "",
				},
				cardinality: link.cardinality ?? link.outgoingCardinality ?? "SINGLE",
				linkedEntityTypeId,
				required: link.required === true,
			},
		];
	});
	return {
		...entity,
		propertiesV3: properties,
		extendsInterfaces,
		links,
		actionTypeConstraints: entity.actionTypeConstraints ?? [],
		searchable: entity.searchable ?? true,
		schemaMigrationsEnabled: entity.schemaMigrationsEnabled ?? false,
	};
};

const apply = (request: Json) => {
	const diff = emptyDiff();
	const createdObjectTypes: Record<string, string> = {};
	const createdLinkTypes: Record<string, string> = {};
	const createdActionTypes: Json[] = [];
	const createdActionTypeRids: Record<string, string> = {};
	const createdInterfaceTypes: Record<string, string> = {};
	const createdSharedPropertyTypes: Record<string, string> = {};
	const createdTypeGroups: Record<string, string> = {};
	const interfaceLinkIds: Record<string, string> = {};

	for (const rid of Object.keys(request.objectTypeSchemaMigrations ?? {}))
		diff.affectedObjectTypes[rid] = "UPDATED";

	const pendingTraits: { id: string; spec: Json }[] = [];
	for (const [clientId, change] of Object.entries(
		(request.objectTypes ?? {}) as Json,
	)) {
		const rid = String(change?.update?.rid ?? change?.rid ?? clientId);
		const key = canonicalObjectTypeId(idFromRid(rid));
		const existing = objectTypeDefs.find(
			(item) => item.rid === rid || item.id === key,
		);
		if (change?.type === "delete") {
			const datasetRid =
				existing?.datasetRid ?? datasetRidByName(key) ?? undefined;
			if (!existing && !datasetRid) continue;
			if (existing) {
				objectTypeDefs.splice(objectTypeDefs.indexOf(existing), 1);
				delete state.objectTraits[existing.id];
			}
			if (datasetRid && !state.deletedObjectTypes.includes(datasetRid))
				state.deletedObjectTypes.push(datasetRid);
			delete state.objectTypes[existing?.id ?? key];
			delete state.columnMappings[existing?.id ?? key];
			diff.affectedObjectTypes[existing?.rid ?? `${objectTypeRidPrefix}${key}`] =
				"DELETED";
			continue;
		}
		const spec = change?.create?.objectType ?? change?.update?.objectType ?? change;
		if (!spec) continue;
		const objectType = spec.objectType ?? spec;
		const binding = bindingFromDatasources(
			request.objectTypeDatasources?.[clientId] ??
				request.objectTypeDatasources?.[rid],
			existing?.datasources,
		);
		const known = state.columnMappings[existing?.id ?? key] ?? {};
		const mapping = { ...known, ...binding.mapping };
		binding.mapping = mapping;
		const columnOf = (propertyId: string) => mapping[propertyId] ?? propertyId;
		const isCreate =
			change?.type === "create" || (!existing && !datasetRidByName(key));
		const id = existing
			? existing.id
			: change?.type === "create"
				? String(objectType.apiName ?? objectType.id ?? clientId)
				: key;
		const def = toObjectDef(id, spec, existing, columnOf, binding);
		if (!def) continue;
		pendingTraits.push({ id: def.id, spec });
		const index = objectTypeDefs.findIndex((item) => item.id === def.id);
		if (index >= 0) objectTypeDefs.splice(index, 1, def);
		else objectTypeDefs.push(def);
		state.deletedObjectTypes = state.deletedObjectTypes.filter(
			(item) => item !== def.datasetRid,
		);
		if (clientId !== def.id) state.objectTypeIds[clientId] = def.id;
		state.columnMappings[def.id] = mapping;
		state.objectTypes[def.id] = toObjectTypeEdit(spec, columnOf);
		if (isCreate) {
			createdObjectTypes[clientId] = def.rid;
			diff.affectedObjectTypes[def.rid] = "CREATED";
		} else {
			diff.affectedObjectTypes[def.rid] = "UPDATED";
		}
	}

	for (const [clientId, change] of Object.entries(
		(request.linkTypes ?? {}) as Json,
	)) {
		if (change?.type === "create") {
			const spec = change.create?.linkType;
			const linkTypeId = String(
				spec?.linkTypeId ??
					spec?.definition?.oneToMany?.manyToOneLinkMetadata?.apiName ??
					clientId,
			);
			const def = toLinkDef(linkTypeId, spec?.definition, spec?.status);
			if (!def) continue;
			const index = linkTypeDefs.findIndex((item) => item.id === def.id);
			if (index >= 0) linkTypeDefs.splice(index, 1);
			linkTypeDefs.push(def);
			createdLinkTypes[clientId] = def.rid;
			diff.affectedLinkTypes[def.rid] = "CREATED";
			continue;
		}
		const rid = String(change?.update?.rid ?? change?.rid ?? clientId);
		const existing = linkTypeDefs.find(
			(item) => item.rid === rid || item.id === idFromRid(rid),
		);
		if (!existing) continue;
		if (change?.type === "delete") {
			linkTypeDefs.splice(linkTypeDefs.indexOf(existing), 1);
			diff.affectedLinkTypes[existing.rid] = "DELETED";
			continue;
		}
		if (change?.type !== "update") continue;
		const spec = change.update?.linkType ?? change.update;
		const def = toLinkDef(
			existing.id,
			spec?.definition,
			spec?.status,
			existing,
		);
		if (!def) continue;
		linkTypeDefs.splice(linkTypeDefs.indexOf(existing), 1, def);
		diff.affectedLinkTypes[def.rid] = "UPDATED";
	}

	for (const [clientId, spec] of Object.entries(
		(request.actionTypesToCreate ?? {}) as Json,
	)) {
		const rid =
			request.__actionRids?.[clientId] ??
			`ri.actions.main.action-type.${randomUUID()}`;
		const def = toActionDef(rid, spec);
		state.actionTypes[rid] = def;
		createdActionTypes.push(def);
		createdActionTypeRids[clientId] = rid;
		diff.affectedActionTypes[rid] = "CREATED";
	}

	for (const [rid, spec] of Object.entries(
		(request.actionTypesToUpdate ?? {}) as Json,
	)) {
		if (!state.actionTypes[rid]) continue;
		state.actionTypes[rid] = toActionDef(rid, spec?.actionType ?? spec);
		diff.affectedActionTypes[rid] = "UPDATED";
	}

	const deletions = request.actionTypesToDelete;
	const deletedRids: string[] = Array.isArray(deletions)
		? deletions
		: Object.keys(deletions ?? {});
	for (const rid of deletedRids) {
		if (!state.actionTypes[rid]) continue;
		delete state.actionTypes[rid];
		diff.affectedActionTypes[rid] = "DELETED";
	}

	const storeCustom = (
		plural: string,
		kind: string,
		ridPrefix: string,
		bucket: Record<string, Json>,
		created: Record<string, string>,
		affected: Record<string, Change>,
		prepare?: (entity: Json) => Json,
	) => {
		for (const [clientId, change] of Object.entries(
			flatChanges(request, plural, kind),
		)) {
			const rid = String(change?.update?.rid ?? change?.rid ?? clientId);
			const existingRid = Object.keys(bucket).find(
				(key) => key === rid || idFromRid(key) === idFromRid(rid),
			);
			if (change?.type === "delete") {
				if (!existingRid) continue;
				delete bucket[existingRid];
				affected[existingRid] = "DELETED";
				continue;
			}
			const stored = storedEntity(
				kind,
				ridPrefix,
				clientId,
				change?.create?.[kind] ?? change?.update?.[kind] ?? change,
				existingRid ? bucket[existingRid] : undefined,
			);
			const entity = prepare ? prepare(stored) : stored;
			if (existingRid && existingRid !== entity.rid) delete bucket[existingRid];
			bucket[entity.rid] = entity;
			if (change?.type === "create" || !existingRid) {
				created[clientId] = entity.rid;
				affected[entity.rid] = "CREATED";
			} else {
				affected[entity.rid] = "UPDATED";
			}
		}
	};
	const resolveRef = (ref: unknown, kind: "shared" | "interface" | "group") => {
		const key = refKey(ref);
		if (!key) return undefined;
		const created =
			kind === "shared"
				? createdSharedPropertyTypes
				: kind === "interface"
					? createdInterfaceTypes
					: createdTypeGroups;
		if (created[key]) return created[key];
		const bucket =
			kind === "shared"
				? state.sharedPropertyTypes
				: kind === "interface"
					? state.interfaceTypes
					: state.typeGroups;
		if (bucket[key]) return key;
		return Object.keys(bucket).find(
			(rid) => idFromRid(rid) === idFromRid(key) || bucket[rid].apiName === key,
		);
	};
	storeCustom(
		"sharedPropertyTypes",
		"sharedPropertyType",
		"ri.ontology.main.shared-property",
		state.sharedPropertyTypes,
		createdSharedPropertyTypes,
		diff.affectedSharedPropertyTypes,
	);
	storeCustom(
		"typeGroups",
		"typeGroup",
		"ri.ontology.main.type-group",
		state.typeGroups,
		createdTypeGroups,
		diff.affectedTypeGroups,
	);
	storeCustom(
		"interfaceTypes",
		"interfaceType",
		"ri.ontology.main.interface",
		state.interfaceTypes,
		createdInterfaceTypes,
		diff.affectedInterfaceTypes,
		(entity) =>
			normalizeInterface(
				entity,
				(ref, kind) => resolveRef(ref, kind),
				interfaceLinkIds,
			),
	);

	for (const { id, spec } of pendingTraits) {
		const objectType = spec.objectType ?? spec;
		const before = state.objectTraits[id];
		const traits: ObjectTraits = {
			interfaces: [],
			typeGroups: [],
			sharedProperties: {},
		};
		const groupRefs = objectType.typeGroups;
		if (groupRefs === undefined && before) traits.typeGroups = before.typeGroups;
		for (const ref of (groupRefs ?? []) as unknown[]) {
			const rid = resolveRef(ref, "group");
			if (rid) traits.typeGroups.push(rid);
		}
		const propertyTypes = objectType.propertyTypes as Json | undefined;
		if (propertyTypes === undefined && before)
			traits.sharedProperties = before.sharedProperties;
		for (const [key, property] of Object.entries(propertyTypes ?? {}) as [
			string,
			Json,
		][]) {
			const rid = resolveRef(property?.sharedPropertyTypeId, "shared");
			if (rid)
				traits.sharedProperties[String(property?.id ?? property?.apiName ?? idFromRid(key))] = rid;
		}
		const implemented = (objectType.implementsInterfaces2 ??
			objectType.implementsInterfaces) as Json[] | undefined;
		if (implemented === undefined && before) traits.interfaces = before.interfaces;
		for (const item of implemented ?? []) {
			const interfaceTypeRid = resolveRef(
				item.interfaceTypeRidOrIdInRequest ??
					item.interfaceTypeRid ??
					item.interfaceType?.rid,
				"interface",
			);
			if (!interfaceTypeRid) continue;
			const properties: Record<string, string> = {};
			for (const implementation of (item.propertiesV2 ?? []) as Json[]) {
				const target = implementation.propertyImplementation;
				const propertyId =
					target?.propertyTypeId?.propertyTypeId ??
					target?.propertyTypeId ??
					implementation.propertyTypeId?.propertyTypeId ??
					implementation.propertyTypeId;
				const key = refKey(implementation.interfacePropertyTypeRidOrIdInRequest);
				if (!propertyId || !key) continue;
				properties[interfacePropertyRid(interfaceTypeRid, key)] = String(propertyId);
			}
			for (const [key, value] of Object.entries(
				(item.properties ?? {}) as Json,
			)) {
				const propertyId = value?.propertyTypeRid ?? value?.propertyTypeId ?? value;
				if (!propertyId) continue;
				properties[interfacePropertyRid(interfaceTypeRid, key)] = idFromRid(String(propertyId));
			}
			const links: Record<string, InterfaceLinkImplementation[]> = {};
			for (const entry of (item.linksV2 ?? []) as Json[]) {
				const key = refKey(entry.interfaceLinkTypeRidOrIdInRequest);
				if (!key) continue;
				const linkRid = interfaceLinkIds[key] ?? key;
				links[linkRid] = ((entry.linkTypes ?? []) as Json[]).flatMap((linkType) => {
					const ref = linkType.linkTypeRidOrId ?? linkType.linkTypeRid;
					const value = refKey(ref);
					if (!value) return [];
					const linkTypeRid = String(value).startsWith("ri.")
						? String(value)
						: (createdLinkTypes[value] ?? `ri.ontology.main.link-type.${value}`);
					return [
						{
							linkTypeRid,
							startingFromLinkTypeSide:
								linkType.linkTypeSide ?? linkType.startingFromLinkTypeSide ?? null,
						},
					];
				});
			}
			traits.interfaces.push({ interfaceTypeRid, properties, links });
		}
		if (
			traits.interfaces.length ||
			traits.typeGroups.length ||
			Object.keys(traits.sharedProperties).length
		)
			state.objectTraits[id] = traits;
		else delete state.objectTraits[id];
		if (!diff.affectedObjectTypes[`ri.ontology.main.object-type.${id}`])
			diff.affectedObjectTypes[`ri.ontology.main.object-type.${id}`] = "UPDATED";
	}
	for (const [kind, rid] of [
		["interfaces", Object.keys(diff.affectedInterfaceTypes)],
		["shared", Object.keys(diff.affectedSharedPropertyTypes)],
		["groups", Object.keys(diff.affectedTypeGroups)],
	] as const)
		for (const removed of rid.filter(
			(key) =>
				(diff.affectedInterfaceTypes[key] ??
					diff.affectedSharedPropertyTypes[key] ??
					diff.affectedTypeGroups[key]) === "DELETED",
		))
			for (const [id, traits] of Object.entries(state.objectTraits)) {
				if (kind === "interfaces")
					traits.interfaces = traits.interfaces.filter(
						(item) => item.interfaceTypeRid !== removed,
					);
				if (kind === "groups")
					traits.typeGroups = traits.typeGroups.filter((item) => item !== removed);
				if (kind === "shared")
					for (const [name, shared] of Object.entries(traits.sharedProperties))
						if (shared === removed) delete traits.sharedProperties[name];
				if (
					!traits.interfaces.length &&
					!traits.typeGroups.length &&
					!Object.keys(traits.sharedProperties).length
				)
					delete state.objectTraits[id];
			}

	return {
		diff,
		result: {
			createdObjectTypes,
			createdLinkTypes,
			createdActionTypes,
			createdActionTypeRids,
			createdInterfaceTypes,
			createdSharedPropertyTypes,
			createdTypeGroups,
		},
	};
};

const diffSize = (diff: Diff) =>
	Object.values(diff).reduce(
		(total, entries) => total + Object.keys(entries).length,
		0,
	);

const persist = async () => {
	await flush();
	await kvSet("fossantir", "ontology-changes", state);
};

const snapshot = () => {
	const saved = {
		objectTypeDefs: structuredClone(objectTypeDefs),
		linkTypeDefs: structuredClone(linkTypeDefs),
		objectTypes: structuredClone(state.objectTypes),
		actionTypes: structuredClone(state.actionTypes),
		sharedPropertyTypes: structuredClone(state.sharedPropertyTypes),
		interfaceTypes: structuredClone(state.interfaceTypes),
		typeGroups: structuredClone(state.typeGroups),
		objectTraits: structuredClone(state.objectTraits),
		objectTypeIds: structuredClone(state.objectTypeIds),
		columnMappings: structuredClone(state.columnMappings),
		deletedObjectTypes: structuredClone(state.deletedObjectTypes),
	};
	return () => {
		objectTypeDefs.splice(0, objectTypeDefs.length, ...saved.objectTypeDefs);
		linkTypeDefs.splice(0, linkTypeDefs.length, ...saved.linkTypeDefs);
		state.objectTypes = saved.objectTypes;
		state.actionTypes = saved.actionTypes;
		state.sharedPropertyTypes = saved.sharedPropertyTypes;
		state.interfaceTypes = saved.interfaceTypes;
		state.typeGroups = saved.typeGroups;
		state.objectTraits = saved.objectTraits;
		state.objectTypeIds = saved.objectTypeIds;
		state.columnMappings = saved.columnMappings;
		state.deletedObjectTypes = saved.deletedObjectTypes;
	};
};

export const masterBranchRid = "ri.ontology.main.branch.fossantir-master";

export const branchOf = (rid: unknown): OntologyBranch | undefined =>
	typeof rid === "string" ? state.branches[rid] : undefined;
export const allBranches = () => Object.values(state.branches);

export const refreshBranches = async () => {
	const stored = await kvGet<State>("fossantir", "ontology-changes");
	if (stored?.branches) state.branches = stored.branches;
};

export const branchVersionRid = (branch: OntologyBranch) =>
	branch.status === "merged"
		? versionRid()
		: `ri.ontology.main.ontology-version.fossantir-${branch.baseVersion}-${branch.rid.split(".").at(-1)}-b${branch.requests.length}`;

export const branchRebasedVersionRid = (branch: OntologyBranch) =>
	versionRid(branch.baseVersion);

export const createBranch = async (request: Json) => {
	await assertOntologyEdit();
	const base = Number(
		String(request?.createAtOntologyVersion ?? "").match(/fossantir-(\d+)/)?.[1],
	);
	const branch: OntologyBranch = {
		rid: `ri.ontology.main.branch.${randomUUID()}`,
		displayName: String(request?.displayName ?? request?.name ?? "Branch"),
		description: request?.description ?? null,
		parentBranchRid: String(request?.parentBranchRid ?? masterBranchRid),
		baseVersion: base >= 1 && base <= state.version ? base : state.version,
		createdAt: new Date().toISOString(),
		createdBy: currentUser().id,
		locked: false,
		status: "active",
		datasourceBranchId: request?.datasourceBranchId ?? null,
		globalBranchRid: request?.globalBranchRid ?? null,
		organizationMarkings: [],
		branchMarkings: [],
		requests: [],
		diff: emptyDiff(),
		changeProposalTaskRid: null,
	};
	state.branches[branch.rid] = branch;
	await persist();
	return branch;
};

export const branchByChangeProposalTaskRid = (taskRid: string) =>
	allBranches().find((branch) => branch.changeProposalTaskRid === taskRid);

export const updateBranch = async (
	rid: string,
	change: Partial<OntologyBranch>,
) => {
	await assertOntologyEdit();
	const branch = state.branches[rid];
	if (!branch) return undefined;
	Object.assign(branch, change);
	await persist();
	return branch;
};

const mergeDiff = (target: Diff, source: Diff) => {
	for (const key of Object.keys(emptyDiff()) as (keyof Diff)[])
		for (const [rid, change] of Object.entries(source[key] ?? {})) {
			const previous = target[key][rid];
			if (previous === "CREATED" && change === "DELETED") {
				delete target[key][rid];
				continue;
			}
			target[key][rid] = previous === "CREATED" ? "CREATED" : change;
		}
};

export const branchConflicts = (rid: string) => {
	const branch = state.branches[rid];
	if (!branch) return [];
	const mainline = emptyDiff();
	for (const [key, entry] of Object.entries(state.diffs)) {
		const [start] = key.split("->").map(Number);
		if (start >= branch.baseVersion) mergeDiff(mainline, entry);
	}
	const kinds: [keyof Diff, string][] = [
		["affectedObjectTypes", "objectType"],
		["affectedLinkTypes", "linkType"],
		["affectedActionTypes", "actionType"],
		["affectedInterfaceTypes", "interfaceType"],
		["affectedSharedPropertyTypes", "sharedPropertyType"],
		["affectedTypeGroups", "typeGroup"],
	];
	return kinds.flatMap(([kind, entityType]) =>
		Object.keys(branch.diff[kind]).flatMap((entityRid) =>
			mainline[kind][entityRid]
				? [{ entityRid, entityType, mainline: mainline[kind][entityRid] }]
				: [],
		),
	);
};

export const discardBranchChanges = async (rid: string) => {
	await assertOntologyEdit();
	const branch = state.branches[rid];
	if (!branch) return undefined;
	branch.requests = [];
	branch.diff = emptyDiff();
	await persist();
	return branch;
};

export const mergeBranch = async (rid: string) => {
	await assertOntologyEdit();
	const branch = state.branches[rid];
	if (branch?.status !== "active") return undefined;
	for (const request of branch.requests)
		await modifyOntology({ ...request, ontologyBranchRid: masterBranchRid });
	branch.status = "merged";
	await persist();
	return branch;
};

export const branchByVersion = (version: unknown) =>
	typeof version === "string"
		? Object.values(state.branches).find(
				(branch) =>
					branch.status === "active" && branchVersionRid(branch) === version,
			)
		: undefined;

export const withBranchView = async <T>(
	branch: OntologyBranch | undefined,
	run: () => Promise<T>,
): Promise<T> => {
	if (branch?.status !== "active") return run();
	const restore = snapshot();
	try {
		for (const request of branch.requests) apply(request);
		return await run();
	} finally {
		restore();
	}
};

export const previewOntologyModification = (request: Json) => {
	const errors: Json[] = [];
	for (const [id, change] of Object.entries((request.objectTypes ?? {}) as Json)) {
		if (change?.type !== "create") continue;
		const spec = change.create?.objectType;
		const apiName = spec?.apiName ?? spec?.id ?? id;
		if (objectTypeDefs.some((item) => item.id === apiName))
			errors.push({ errorType: { type: "duplicateApiName", duplicateApiName: {} }, errorData: { apiName } });
	}
	if (errors.length) return { type: "error", error: { errors } };
	const restore = snapshot();
	try {
		apply(request);
		return { type: "success", success: {} };
	} finally {
		restore();
	}
};

export const ontologyModificationHistory = async (branchRid?: unknown) => {
	const persisted = await kvGet<State>("fossantir", "ontology-changes");
	const attributions = persisted?.versionAttributions ?? state.versionAttributions;
	const newest = branchOf(branchRid)?.baseVersion ?? Number.POSITIVE_INFINITY;
	return Object.entries(persisted?.diffs ?? state.diffs)
		.map(([range, diff]) => ({ versions: range.split("->").map(Number), diff }))
		.filter(({ versions }) => versions[1] <= newest)
		.sort((a, b) => b.versions[1] - a.versions[1])
		.flatMap(({ versions: [previous, version], diff }) => {
			const attribution = attributions[versionRid(version)];
			if (!attribution) return [];
			return [{
				ontologyVersion: versionRid(version),
				previousOntologyVersion: versionRid(previous),
				attribution: { author: attribution.author, date: attribution.lastUpdatedAt },
				summary: {
					...emptyDiff(),
					affectedObjectTypeDatasources: {},
					affectedObjectTypeEntityMetadatas: {},
					affectedObjectTypeSchemaMigrations: {},
					affectedManyToManyLinkTypeDatasources: {},
					affectedLinkTypeEntityMetadatas: {},
					affectedRuleSets: {},
					...diff,
				},
			}];
		});
};

export const entityModificationHistory = async (rid: string, branchRid?: unknown) =>
	(await ontologyModificationHistory(branchRid)).flatMap(({ summary, ...item }) => {
		const changeType = Object.values(summary)
			.map((changes) => (changes as Record<string, string>)[rid])
			.find(Boolean);
		return changeType ? [{ ...item, entityRid: rid, changeType }] : [];
	});

export const earliestEntityAttribution = async (rid: string) => {
	const persisted = await kvGet<State>("fossantir", "ontology-changes");
	const versions = Object.entries(persisted?.diffs ?? state.diffs)
		.filter(([, diff]) => Object.values(diff).some((changes) => Object.hasOwn(changes, rid)))
		.map(([range]) => Number(range.split("->")[1]));
	if (!versions.length) return undefined;
	const ontologyVersion = versionRid(versions.reduce((earliest, version) => Math.min(earliest, version)));
	const attribution = (persisted?.versionAttributions ?? state.versionAttributions)[ontologyVersion];
	return { ontologyVersion, ...attribution };
};

export const modifyOntology = async (request: Json) => {
	await assertOntologyEdit();
	const branch = branchOf(request.ontologyBranchRid);
	if (branch && branch.status === "active") {
		const restore = snapshot();
		const applied = (() => {
			try {
				return apply(request);
			} finally {
				restore();
			}
		})();
		mergeDiff(branch.diff, applied.diff);
		branch.requests.push({
			...request,
			__actionRids: applied.result.createdActionTypeRids,
		});
		await persist();
		return { ontologyVersion: branchVersionRid(branch), ...applied.result };
	}
	const { diff, result } = apply(request);
	if (diffSize(diff) > 0) {
		const base = state.version;
		state.version += 1;
		state.diffs[`${base}->${state.version}`] = diff;
		const migrations = Object.entries((request.objectTypeSchemaMigrations ?? {}) as Json);
		if (migrations.length)
			state.schemaMigrations[`${base}->${state.version}`] = Object.fromEntries(
				migrations.map(([rid, change]) => [rid, change?.newVersion?.migrations ?? []]),
			);
		state.versionAttributions[versionRid()] = {
			author: currentUser().id,
			lastUpdatedAt: new Date().toISOString(),
		};
		await persist();
	}
	return { ontologyVersion: versionRid(), ...result };
};

const versionNumber = (rid: unknown) =>
	Number(String(rid ?? "").match(/fossantir-(\d+)$/)?.[1] ?? 1);

export const diffBetween = (from: unknown, to: unknown) => {
	const onBranch = branchByVersion(to);
	if (onBranch)
		return {
			...onBranch.diff,
			affectedObjectTypeDatasources: {},
			affectedObjectTypeEntityMetadatas: {},
			affectedObjectTypeSchemaMigrations: {},
			affectedManyToManyLinkTypeDatasources: {},
			affectedLinkTypeEntityMetadatas: {},
			affectedRuleSets: {},
		};
	const merged = {
		...emptyDiff(),
		affectedObjectTypeDatasources: {},
		affectedObjectTypeEntityMetadatas: {},
		affectedObjectTypeSchemaMigrations: {},
		affectedManyToManyLinkTypeDatasources: {},
		affectedLinkTypeEntityMetadatas: {},
		affectedRuleSets: {},
	};
	const low = versionNumber(from);
	const high = versionNumber(to);
	for (const [key, entry] of Object.entries(state.diffs)) {
		const [start, end] = key.split("->").map(Number);
		if (start < low || end > high) continue;
		Object.assign(merged.affectedObjectTypes, entry.affectedObjectTypes ?? {});
		Object.assign(merged.affectedLinkTypes, entry.affectedLinkTypes ?? {});
		Object.assign(merged.affectedActionTypes, entry.affectedActionTypes ?? {});
		Object.assign(merged.affectedInterfaceTypes, entry.affectedInterfaceTypes ?? {});
		Object.assign(
			merged.affectedSharedPropertyTypes,
			entry.affectedSharedPropertyTypes ?? {},
		);
		Object.assign(merged.affectedTypeGroups, entry.affectedTypeGroups ?? {});
	}
	return merged;
};
