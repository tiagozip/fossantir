import { kvGet, kvSet } from "../db";
import {
	createOntologyRecord,
	deleteOntologyRecord,
	updateOntologyRecord,
	visibleOntologyRecords,
} from "../lib/ontology-registry";
import { OntologyGrantError } from "../lib/ontology-grants";
import { derivedFields, geohashProperties } from "../lib/geo";
import { currentUser } from "../lib/current-user";
import { saveState as saveCompassState, state as compassState } from "../lib/compass-state";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { readabilityFor } from "../lib/access";
import { can } from "../lib/authz";
import { actionTypeOrganizations } from "./action-type-organizations";
import { saveOntologyRuleSets } from "./ontology-formatting";
import {
	canonicalObjectTypeId,
	allBranches,
	branchByVersion,
	branchByChangeProposalTaskRid,
	refreshBranches,
	branchConflicts,
	branchOf,
	branchRebasedVersionRid,
	branchVersionRid,
	createBranch,
	customInterfaceTypes,
	customSharedPropertyTypes,
	customTypeGroups,
	diffBetween,
	isObjectTypeDeleted,
	discardBranchChanges,
	interfaceAncestors,
	masterBranchRid,
	mergeBranch,
	modifyOntology,
	previewOntologyModification,
	entityModificationHistory,
	ontologyModificationHistory,
	type OntologyBranch,
	objectTraits,
	objectTypeEdit,
	objectTypesByInterface,
	objectTypesBySharedProperty,
	objectTypesByTypeGroup,
	updateBranch,
	versionRid,
	withBranchView,
} from "../lib/ontology-changes";
import { createTask } from "./approvals";
import {
	datasetSources,
	type Field,
	linkTypeDefs,
	objectTypeDefs,
	resources,
	org,
	schemaOf,
	titleFieldOf,
} from "../lib/store";
import { isMediaReferenceProperty, vulcanTypeClass } from "../lib/vulcan";
import { json, type Service } from "../router";
import { allActionTypes } from "./objects-writeback";
import { trashedRids } from "./compass";
import { ontologyMetadataSearch } from "./ontology-metadata-search";
import schemaMigrations from "./ontology-schema-migrations";

const PREFIX = "/ontology-metadata/api";

const ontologyRid = "ri.ontology.main.ontology.fossantir";
const ontologyBranchRid = "ri.ontology.main.branch.fossantir-master";

const otRid = (name: string) => `ri.ontology.main.object-type.${name}`;
const ltRid = (name: string) => `ri.ontology.main.link-type.${name}`;
const ptRid = (object: string, field: string) =>
	`ri.ontology.main.property.${object}.${field}`;

const fieldType = (type: string) => {
	const t = type.toLowerCase();
	if (t === "integer") return { type: "integer", integer: {} };
	if (t === "long") return { type: "long", long: {} };
	if (t === "short") return { type: "integer", integer: {} };
	if (t === "double") return { type: "double", double: {} };
	if (t === "float") return { type: "float", float: {} };
	if (t === "boolean") return { type: "boolean", boolean: {} };
	if (t === "date") return { type: "date", date: {} };
	if (t === "timestamp") return { type: "timestamp", timestamp: {} };
	if (t === "geohash" || t === "geopoint") return { type: "geohash", geohash: {} };
	if (t === "geoshape") return { type: "geoshape", geoshape: {} };
	return { type: "string", string: {} };
};

const activeStatus = { type: "active", active: {} };

const icon = (locator: string, color: string) => ({
	type: "blueprint",
	blueprint: { locator, color },
});

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const geoClasses: Record<string, string> = {
	lat: "latitude",
	latitude: "latitude",
	lon: "longitude",
	lng: "longitude",
	longitude: "longitude",
};

const propertyType = (object: string, field: Field) => {
	const rid = ptRid(object, field.name);
	const sharedRid = objectTraits(object)?.sharedProperties[field.name] ?? null;
	const sharedApiName = sharedRid
		? (customSharedPropertyTypes().find((item) => item.rid === sharedRid)
				?.apiName ?? null)
		: null;
	const edit = objectTypeEdit(object)?.properties[field.name];
	const geohash = geohashProperties.has(`${object}.${field.name}`);
	const geo = geohash
		? "geohash"
		: field.type === "GEOSHAPE"
			? "geojson"
			: geoClasses[field.name];
	return {
		rid,
		id: field.name,
		apiName: field.name,
		typeClasses: edit?.typeClasses
			? edit.typeClasses
			: geo
				? [{ kind: "geo", name: geo }]
				: vulcanTypeClass(object, field.name),
		sharedPropertyTypeApiName: sharedApiName,
		sharedPropertyTypeRid: sharedRid,
		displayMetadata: edit?.displayMetadata ?? {
			displayName: titleCase(field.name.replace(/_/g, " ")),
			description: null,
			visibility: "NORMAL",
		},
		dataConstraints: field.nullable
			? null
			: {
					nullabilityV2: { noEmptyValues: true, noNullValues: true },
					propertyTypeConstraints: [],
				},
		type: isMediaReferenceProperty(object, field.name)
			? { type: "mediaReference", mediaReference: { schema: [] } }
			: fieldType(geohash ? "geohash" : field.type),
		status: edit?.status ?? activeStatus,
		indexedForSearch: true,
		baseFormatter: null,
		ruleSetBinding: null,
		valueType: field.valueTypeRid ? { rid: field.valueTypeRid } : null,
	};
};

export const objectTypeVisibility = (name: string) =>
	objectTypeEdit(name)?.displayMetadata?.visibility ?? "PROMINENT";

export const objectTypeDisplay = (name: string) => {
	const edited = objectTypeEdit(name)?.displayMetadata;
	return {
		displayName:
			edited?.displayName ??
			(
				{
					tracked_assets: "Tracked asset",
					areas_of_interest: "Area of interest",
					inv_organizations: "Organization",
					inv_people: "Person",
					inv_events: "Event",
				} as Record<string, string>
			)[name] ??
			titleCase(name).replace(/s$/, ""),
		pluralDisplayName:
			edited?.pluralDisplayName ?? titleCase(name.replace(/_/g, " ")),
		description: edited?.description ?? `${titleCase(name)} object type`,
	};
};

const buildObjectType = (
	datasetRid: string,
	name: string,
	color: string,
	locator: string,
) => {
	const schema = schemaOf(datasetRid);
	const registered = objectTypeDefs.find(
		(def) => def.datasetRid === datasetRid,
	);
	const derived = derivedFields(name);
	const derivedNames = new Set(derived.map((field) => field.name));
	const declared = registered?.properties.filter(
		(field) => !derivedNames.has(field.name),
	);
	const fields = [
		...(declared?.length ? declared : (schema?.fields ?? [])),
		...derived,
	];
	const propertyTypes: Record<string, ReturnType<typeof propertyType>> = {};
	for (const f of fields) {
		const pt = propertyType(name, f);
		propertyTypes[pt.rid] = pt;
	}
	const primaryKeyField = registered?.primaryKey ?? fields[0]?.name;
	const primaryKeys = primaryKeyField ? [ptRid(name, primaryKeyField)] : [];
	const titleField =
		titleFieldOf(fields, primaryKeyField ?? "", registered?.titleProperty) ||
		primaryKeyField;
	const edit = objectTypeEdit(name);
	const traits = objectTraits(name);
	const allImplemented = Object.fromEntries(
		(traits?.interfaces ?? []).flatMap((item) =>
			[item.interfaceTypeRid, ...interfaceAncestors(item.interfaceTypeRid)].map(
				(rid) => [rid, { interfaceTypeRid: rid }],
			),
		),
	);
	return {
		rid: otRid(name),
		id: name,
		apiName: name,
		typeGroups: traits?.typeGroups ?? [],
		displayMetadata: {
			...objectTypeDisplay(name),
			displayName:
				objectTypeEdit(name)?.displayMetadata?.displayName ??
				registered?.displayName ??
				objectTypeDisplay(name).displayName,
			pluralDisplayName:
				objectTypeEdit(name)?.displayMetadata?.pluralDisplayName ??
				registered?.pluralDisplayName ??
				objectTypeDisplay(name).pluralDisplayName,
			icon: icon(locator, color),
			visibility: "PROMINENT",
			groupDisplayName: null,
			...edit?.displayMetadata,
		},
		primaryKeys,
		titlePropertyTypeRid: titleField ? ptRid(name, titleField) : null,
		propertyTypes,
		implementsInterfaces: [],
		implementsInterfaces2: (traits?.interfaces ?? []).map((item) => ({
			interfaceTypeRid: item.interfaceTypeRid,
			properties: Object.fromEntries(
				Object.entries(item.properties).map(([interfacePropertyRid, id]) => [
					interfacePropertyRid,
					{ propertyTypeRid: ptRid(name, id) },
				]),
			),
			links: {},
			linksV2: item.links ?? {},
			actionTypes: {},
		})),
		allImplementedInterfacesByRid: allImplemented,
		allImplementsInterfaces: allImplemented,
		status: edit?.status ?? activeStatus,
		traits: {
			eventMetadata: null,
			actionLogMetadata: null,
			timeSeriesMetadata: null,
			sensorTrait: null,
			workflowObjectTypeTraits: [],
		},
		redacted: null,
		datasetRid,
	};
};

const palette = [
	{ color: "#4C90F0", locator: "airplane" },
	{ color: "#62D96B", locator: "map-marker" },
	{ color: "#FFB366", locator: "cube" },
	{ color: "#C274C2", locator: "database" },
];
const datasetStyle = (resource: { name: string, rid: string }) => {
	if (resource.name === "tracked_assets")
		return { color: "#4C90F0", locator: "locate" };
	if (resource.name === "areas_of_interest")
		return { color: "#62D96B", locator: "circle" };
	const hash = Array.from(resource.rid).reduce(
		(acc, char) => (acc * 31 + char.charCodeAt(0)) | 0,
		0,
	);
	return palette[Math.abs(hash) % palette.length];
};

const unregisteredDatasets = () =>
	resources.filter(
		(resource) =>
			resource.type === "dataset" &&
			!objectTypeDefs.some((def) => def.datasetRid === resource.rid) &&
			!isObjectTypeDeleted(resource.rid),
	);

export const objectTypeIcon = (datasetRid: string, name?: string) => {
	const edited = name
		? objectTypeEdit(name)?.displayMetadata?.icon?.blueprint
		: undefined;
	if (edited?.locator) return { color: edited.color, locator: edited.locator };
	const registered = objectTypeDefs.find((def) => def.datasetRid === datasetRid);
	const nameToHash = registered?.apiName ?? name ?? datasetRid;
	if (nameToHash === "tracked_assets")
		return { color: "#4C90F0", locator: "locate" };
	if (nameToHash === "areas_of_interest")
		return { color: "#62D96B", locator: "circle" };
	const hash = Array.from(datasetRid).reduce(
		(acc, char) => (acc * 31 + char.charCodeAt(0)) | 0,
		0,
	);
	return palette[Math.abs(hash) % palette.length];
};

export const allObjectTypes = () => [
	...unregisteredDatasets().map((resource) => {
		const style = datasetStyle(resource);
		return buildObjectType(
			resource.rid,
			resource.name,
			style.color,
			style.locator,
		);
	}),
	...objectTypeDefs.map((def, index) => {
		const style = palette[index % palette.length];
		return buildObjectType(def.datasetRid, def.id, style.color, style.locator);
	}),
].filter((entity) => !trashedRids.has(entity.rid));

type LinkSpec = {
	id: string;
	oneSide: string;
	oneKey: string;
	manySide: string;
	manyKey: string;
	manyApiName: string;
	manyDisplayName: string;
	manyPluralDisplayName: string;
	oneApiName: string;
	oneDisplayName: string;
	onePluralDisplayName: string;
	manyTypeClasses?: string;
	oneTypeClasses?: string;
};

const linkSpecs = (): LinkSpec[] =>
	linkTypeDefs.map((def) => ({
		id: def.id,
		oneSide: def.fromObjectType,
		oneKey: def.fromKey,
		manySide: def.toObjectType,
		manyKey: def.toKey,
		manyApiName: def.metadata.manyApiName ?? def.toObjectType,
		manyDisplayName:
			def.metadata.manyDisplayName ??
			def.metadata.manyPluralDisplayName ??
			def.toObjectType,
		manyPluralDisplayName:
			def.metadata.manyPluralDisplayName ?? def.toObjectType,
		oneApiName: def.metadata.oneApiName ?? def.fromObjectType,
		oneDisplayName: def.metadata.oneDisplayName ?? def.fromObjectType,
		onePluralDisplayName:
			def.metadata.onePluralDisplayName ?? def.fromObjectType,
		manyTypeClasses: def.metadata.manyTypeClasses,
		oneTypeClasses: def.metadata.oneTypeClasses,
	}));

export const allLinkTypes = () => {
	const objects = allObjectTypes();
	const linkMeta = (
		apiName: string,
		displayName: string,
		pluralDisplayName: string,
		typeClasses: string | undefined,
	) => ({
		apiName,
		displayMetadata: {
			displayName,
			pluralDisplayName,
			groupDisplayName: null,
			visibility: "NORMAL",
		},
		typeClasses: typeClasses ? JSON.parse(typeClasses) : [],
		status: activeStatus,
	});
	const linkTypesByRid: Record<string, unknown> = {};
	for (const spec of linkSpecs()) {
		const one = objects.find((object) => object.id === spec.oneSide);
		const many = objects.find((object) => object.id === spec.manySide);
		if (!one || !many) continue;
		if (!schemaOf(one.datasetRid)?.fields.some((f) => f.name === spec.oneKey))
			continue;
		if (!schemaOf(many.datasetRid)?.fields.some((f) => f.name === spec.manyKey))
			continue;
		const rid = ltRid(spec.id);
		linkTypesByRid[rid] = {
			rid,
			id: spec.id,
			definition: {
				type: "oneToMany",
				oneToMany: {
					objectTypeRidOneSide: one.rid,
					objectTypeRidManySide: many.rid,
					oneToManyLinkMetadata: linkMeta(
						spec.manyApiName,
						spec.manyDisplayName,
						spec.manyPluralDisplayName,
						spec.manyTypeClasses,
					),
					manyToOneLinkMetadata: linkMeta(
						spec.oneApiName,
						spec.oneDisplayName,
						spec.onePluralDisplayName,
						spec.oneTypeClasses,
					),
					oneSidePrimaryKeyToManySidePropertyMapping: {
						[ptRid(spec.oneSide, spec.oneKey)]: ptRid(
							spec.manySide,
							spec.manyKey,
						),
					},
					cardinalityHint: "ONE_TO_MANY",
				},
			},
			status: activeStatus,
			redacted: null,
		};
	}

	return Object.values(linkTypesByRid).filter((entity) => !trashedRids.has((entity as { rid: string }).rid));
};

export const ontologyObjectTypeUsage = () => {
	const links = allLinkTypes() as {
		definition?: {
			oneToMany?: {
				objectTypeRidOneSide: string;
				objectTypeRidManySide: string;
			};
		};
	}[];
	const linked = new Set<string>();
	for (const link of links) {
		const pair = link.definition?.oneToMany;
		if (!pair) continue;
		linked.add(pair.objectTypeRidOneSide);
		linked.add(pair.objectTypeRidManySide);
	}
	return allObjectTypes().map((ot) => ({
		rid: ot.rid,
		name: ot.id,
		ontologyRid,
		linked: linked.has(ot.rid),
	}));
};

const ontologyBranch = {
	rid: ontologyBranchRid,
	ontologyBranchRid,
	ontologyRid,
	name: "master",
	displayName: "Master",
	branchId: "master",
	parentBranchRid: null,
	currentOntologyVersion: versionRid(),
	currentSystemOntologyVersion: versionRid(),
	createdAt: "2024-01-01T00:00:00.000Z",
	createdBy: "admin",
	isDefault: true,
	isLocked: false,
	status: { type: "active", active: {} },
};

const masterEntity = () => ({
	...ontologyBranch,
	currentOntologyVersion: versionRid(),
	latestOntologyVersion: versionRid(),
	latestRebasedOntologyVersion: versionRid(),
	branchDetails: { type: "default", default: {} },
});

const branchEntity = (branch: OntologyBranch) => ({
	rid: branch.rid,
	ontologyBranchRid: branch.rid,
	ontologyRid,
	name: branch.displayName,
	displayName: branch.displayName,
	description: branch.description,
	branchId: branch.rid,
	parentBranchRid: branch.parentBranchRid,
	currentOntologyVersion: branchVersionRid(branch),
	currentSystemOntologyVersion: branchVersionRid(branch),
	latestOntologyVersion: branchVersionRid(branch),
	latestRebasedOntologyVersion: branchRebasedVersionRid(branch),
	datasourceBranchId: branch.datasourceBranchId,
	globalBranchRid: branch.globalBranchRid,
	createdAt: branch.createdAt,
	createdBy: branch.createdBy,
	isDefault: false,
	isLocked: branch.locked,
	status:
		branch.status === "active"
			? { type: "active", active: {} }
			: { type: branch.status, [branch.status]: {} },
	branchDetails: {
		type: "nonDefault",
		nonDefault: {
			ontologyBranchRid: branch.rid,
			latestRebasedOntologyVersion: branchRebasedVersionRid(branch),
			datasourceBranchId: branch.datasourceBranchId,
			branchModificationData: branch.diff,
			indexingConfig: {},
		},
	},
});

const userRid = (id: string) =>
	id.startsWith("ri.") ? id : `ri.multipass..user.${id}`;

const proposalLoadEntity = (branch: OntologyBranch) => ({
	rid: branch.rid,
	displayName: branch.displayName,
	description: branch.description,
	branch: {
		rid: branch.rid,
		globalBranch: branch.globalBranchRid ? { rid: branch.globalBranchRid } : null,
		datasourceBranchName: branch.datasourceBranchId,
	},
	attribution: {
		author: branch.createdBy,
		lastUpdatedAt: branch.createdAt,
	},
	latestOntologyVersion: branchVersionRid(branch),
	latestRebasedOntologyVersion: branchRebasedVersionRid(branch),
	ontologyBranchModificationData: {
		contributors: [userRid(branch.createdBy)],
		affectedObjectTypes: Object.keys(branch.diff.affectedObjectTypes),
		affectedLinkTypes: Object.keys(branch.diff.affectedLinkTypes),
		affectedActionTypes: Object.keys(branch.diff.affectedActionTypes),
		affectedRuleSets: [],
		affectedSharedPropertyTypes: Object.keys(branch.diff.affectedSharedPropertyTypes),
		affectedInterfaceTypes: Object.keys(branch.diff.affectedInterfaceTypes),
		affectedObjectTypeEntityMetadatas: [],
		affectedLinkTypeEntityMetadatas: [],
		affectedObjectTypeSchemaMigrations: [],
		affectedTypeGroups: Object.keys(branch.diff.affectedTypeGroups),
		affectedObjectTypeDatasources: [],
		affectedManyToManyLinkTypeDatasources: [],
	},
});

const masterProposalLoadEntity = () => ({
	rid: ontologyBranchRid,
	branch: { rid: ontologyBranchRid, globalBranch: null, datasourceBranchName: null },
	attribution: {
		author: currentUser().id,
		lastUpdatedAt: "2024-01-01T00:00:00.000Z",
	},
	latestOntologyVersion: versionRid(),
	latestRebasedOntologyVersion: versionRid(),
	ontologyBranchModificationData: {
		contributors: [],
		affectedObjectTypes: [],
		affectedLinkTypes: [],
		affectedActionTypes: [],
		affectedRuleSets: [],
		affectedSharedPropertyTypes: [],
		affectedInterfaceTypes: [],
		affectedObjectTypeEntityMetadatas: [],
		affectedLinkTypeEntityMetadatas: [],
		affectedObjectTypeSchemaMigrations: [],
		affectedTypeGroups: [],
		affectedObjectTypeDatasources: [],
		affectedManyToManyLinkTypeDatasources: [],
	},
});

const linkChangeProposalTask = async (branch: OntologyBranch) => {
	if (branch.changeProposalTaskRid) return;
	const task = createTask(
		{
			taskType: "ontology-metadata:approvals",
			title: branch.displayName,
			request: { ontologyBranchRid: branch.rid, title: branch.displayName },
			subtasks: [{ id: "dummy", version: "1" }],
		},
		currentUser().id,
	);
	await updateBranch(branch.rid, { changeProposalTaskRid: task.taskRid });
	branch.changeProposalTaskRid = task.taskRid;
};

const ontologyInformation = {
	ontologyRid,
	apiName: "fossantir",
	displayName: "fossantir",
	description: "fossantir default ontology",
	get currentOntologyVersion() {
		return versionRid();
	},
	get currentSystemOntologyVersion() {
		return versionRid();
	},
	defaultBranchRid: ontologyBranchRid,
	externalMappingConfigurations: [],
	permissionModel: { type: "rolesEnforced", rolesEnforced: {} },
	areRolesEnabled: true,
	ontologyAdminConfig: { suggestProjectsPermissionModel: false },
};

const loadOntologyInformation = async () => {
	const stored = await kvGet<{ version: number }>("fossantir", "ontology-changes");
	return { ...ontologyInformation, currentOntologyVersion: versionRid(stored?.version), currentSystemOntologyVersion: versionRid(stored?.version) };
};

const objectDbConfig = {
	objectDbTypeConfigs: {
		highbury: {
			objectDbConfigs: { "ri.highbury.main.cluster.1": { configValue: "{}" } },
		},
	},
};

const storageBackend = (v2 = false) =>
	v2
		? { type: "objectStorageV2", objectStorageV2: {} }
		: { type: "objectStorageV1", objectStorageV1: {} };

const entityBackend = (v2: boolean) => ({
	targetStorageBackend: storageBackend(v2),
	...(v2 ? { entityConfig: objectDbConfig } : {}),
});

const entityMetadata = (editable = false, v2 = false) => ({
	entityMetadata: {
		arePatchesEnabled: editable,
		...entityBackend(v2),
		editsResolutionStrategies: { strategies: {} },
	},
	datasources: [],
	redacted: null,
});

const isEditable = (datasetRid: string) =>
	!datasetSources.some((source) => source.datasetRid === datasetRid);

const hasDerivedFields = (objectTypeId: string) =>
	derivedFields(objectTypeId).length > 0;

const datasourcesOf = (ot: ReturnType<typeof buildObjectType>) => {
	const derived = new Set(derivedFields(ot.id).map((field) => field.name));
	const properties = Object.values(ot.propertyTypes);
	const declared = objectTypeDefs.find((def) => def.id === ot.id)?.datasources;
	if (declared?.length)
		return declared.map((source) => ({
			rid: source.rid,
			datasource: {
				type: "dataset",
				dataset: {
					datasetRid: source.datasetRid,
					branchId: source.branchId,
					propertyMapping: Object.fromEntries(
						Object.entries(source.propertyMapping).map(([name, column]) => [ptRid(ot.id, name), column]),
					),
				},
			},
		}));
	const sources = [
		{
			rid: `ri.ontology.main.datasource.${ot.id}`,
			datasource: {
				type: "dataset",
				dataset: {
					datasetRid: ot.datasetRid,
					branchId: "master",
					propertyMapping: Object.fromEntries(
						properties
							.filter((property) => !derived.has(property.id))
							.map((property) => [property.rid, property.id]),
					),
				},
			},
		},
	];
	if (derived.size === 0) return sources;
	return [
		...sources,
		{
			rid: `ri.ontology.main.datasource.${ot.id}-derived`,
			datasource: {
				type: "direct",
				direct: {
					directSourceRid: `ri.ontology.main.direct-source.${ot.id}`,
					propertySecurityGroups: {
						groups: [
							{
								rid: `ri.ontology.main.property-security-group.${ot.id}-derived`,
								properties: properties.map((property) => property.rid),
								security: {
									type: "mandatoryOnly",
									mandatoryOnly: {
										policy: { markings: [], assumedMarkings: [] },
									},
								},
								type: { type: "primaryKey", primaryKey: {} },
							},
						],
					},
					propertyMapping: Object.fromEntries(
						properties
							.filter(
								(property) =>
									derived.has(property.id) || ot.primaryKeys.includes(property.rid),
							)
							.map((property) => [
								property.rid,
								{ type: "column", column: property.id },
							]),
					),
				},
			},
		},
	];
};

const objectTypeEntry = (ot: ReturnType<typeof buildObjectType>) => ({
	objectType: ot,
	...entityMetadata(isEditable(ot.datasetRid), hasDerivedFields(ot.id)),
	datasources: datasourcesOf(ot),
});
const linkTypeEntry = (lt: unknown) => ({ linkType: lt, ...entityMetadata() });
const sharedPropertyTypeEntry = (sharedPropertyType: unknown) => ({
	sharedPropertyType,
	...entityMetadata(),
});
const interfaceTypeEntry = (interfaceType: unknown) => ({
	interfaceType,
	...entityMetadata(),
});
const typeGroupEntry = (typeGroup: unknown) => ({
	typeGroup,
	...entityMetadata(),
});

const builtInActionObjectType = (rid: string) =>
	/^ri\.actions\.main\.action-type\.(?:create|modify|delete)-(.+)$/.exec(rid)?.[1];

const once = <T>(build: () => T) => {
	let built: { value: T } | undefined;
	return () => {
		built ??= { value: build() };
		return built.value;
	};
};

const readableEntities = async () => {
	const readability = await readabilityFor();
	const decisions = new Map<string, boolean>();
	const readable = (rid: string) => {
		const known = decisions.get(rid) ?? readability(rid);
		decisions.set(rid, known);
		return known;
	};
	const entities = (keep: <T>(build: () => T) => () => T) => {
		const every = keep(allObjectTypes);
		const objectTypes = keep(() => every().filter(({ datasetRid }) => readable(datasetRid)));
		const linkTypes = keep(() => {
			const rids = new Set(objectTypes().map(({ rid }) => rid));
			return allLinkTypes().filter((link) => {
				const { oneToMany } = (link as { definition: { oneToMany: { objectTypeRidOneSide: string; objectTypeRidManySide: string } } }).definition;
				return rids.has(oneToMany.objectTypeRidOneSide) && rids.has(oneToMany.objectTypeRidManySide);
			});
		});
		const actionTypes = keep(() => {
			const hidden = new Set(every().filter(({ datasetRid }) => !readable(datasetRid)).map(({ id }) => id));
			return allActionTypes().filter((action) => !hidden.has(builtInActionObjectType(action.metadata.rid) ?? ""));
		});
		const objectType = (id: string) => {
			const canonical = canonicalObjectTypeId(id);
			return objectTypes().find((item) => item.rid === id || item.id === id || item.apiName === id || item.id === canonical);
		};
		const linkType = (id: string) =>
			(linkTypes() as { rid: string; id: string }[]).find((item) => item.rid === id || item.id === id);
		return { objectTypes, linkTypes, actionTypes, objectType, linkType };
	};
	return { ...entities((build) => build), snapshot: () => entities(once) };
};
type ReadableEntities = Awaited<ReturnType<typeof readableEntities>>;

const idOf = (ref: unknown): string | undefined => {
	if (typeof ref === "string") return ref;
	const r = ref as Record<string, unknown>;
	const ident = (r?.identifier ?? r) as Record<string, unknown>;
	return (ident?.objectTypeRid ??
		ident?.objectTypeId ??
		ident?.objectTypeApiName ??
		ident?.linkTypeRid ??
		ident?.linkTypeId ??
		ident?.sharedPropertyTypeRid ??
		ident?.sharedPropertyTypeId ??
		ident?.interfaceTypeRid ??
		ident?.interfaceTypeId ??
		ident?.typeGroupRid ??
		ident?.typeGroupId ??
		ident?.rid ??
		ident?.id ??
		ident?.apiName) as string | undefined;
};

const matchesByRidOrId = (items: unknown[], id: string) =>
	items.find(
		(item) =>
			(item as { rid?: string }).rid === id ||
			(item as { id?: string }).id === id ||
			(item as { apiName?: string }).apiName === id,
	);

const requestedCustomEntities = (
	refs: unknown[] | undefined,
	items: unknown[],
) => {
	if (!Array.isArray(refs) || refs.length === 0) return items;
	return refs
		.map((ref) => matchesByRidOrId(items, idOf(ref) ?? ""))
		.filter(Boolean);
};

const requestedActionTypes = (reqBody: { actionTypes?: unknown[] }, view: Pick<ReadableEntities, "actionTypes">) => {
	const refs = Array.isArray(reqBody?.actionTypes) ? reqBody.actionTypes : [];
	const all = view.actionTypes();
	if (!refs.length) return all;
	const wanted = new Set(
		refs.map((ref) =>
			typeof ref === "string"
				? ref
				: ((ref as { actionTypeRid?: string; rid?: string })?.actionTypeRid ??
					(ref as { rid?: string })?.rid ??
					""),
		),
	);
	return all.filter((action) => wanted.has(action.metadata.rid));
};

const resolveEntities = (
	reqBody: {
		objectTypes?: unknown[];
		linkTypes?: unknown[];
		actionTypes?: unknown[];
		sharedPropertyTypes?: unknown[];
		interfaceTypes?: unknown[];
		typeGroups?: unknown[];
	},
	readable: ReadableEntities,
) => {
	const view = readable.snapshot();
	const reqObjects = Array.isArray(reqBody?.objectTypes)
		? reqBody.objectTypes
		: [];
	const reqLinks = Array.isArray(reqBody?.linkTypes) ? reqBody.linkTypes : [];

	const objects = reqObjects.length
		? reqObjects
				.map((ref) => view.objectType(idOf(ref) ?? ""))
				.filter((item) => item !== undefined)
		: view.objectTypes();
	const links = reqLinks.length
		? reqLinks.map((ref) => view.linkType(idOf(ref) ?? "")).filter(Boolean)
		: view.linkTypes();

	return {
		objectTypes: objects.map(objectTypeEntry),
		linkTypes: links.map(linkTypeEntry),
		sharedPropertyTypes: requestedCustomEntities(
			reqBody.sharedPropertyTypes,
			customSharedPropertyTypes(),
		).map(sharedPropertyTypeEntry),
		interfaceTypes: requestedCustomEntities(
			reqBody.interfaceTypes,
			customInterfaceTypes(),
		).map(interfaceTypeEntry),
		typeGroups: requestedCustomEntities(
			reqBody.typeGroups,
			customTypeGroups(),
		).map(typeGroupEntry),
		actionTypes: requestedActionTypes(reqBody, view).map((actionType) => ({
			actionType,
			redacted: null,
		})),
		datasourceTypes: {},
	};
};

type Clause = { type?: string; [key: string]: unknown };
type Matcher = { type?: string; exact?: string; [key: string]: unknown };

const matchText = (matcher: Matcher | undefined, value: string) => {
	if (!matcher) return true;
	if (matcher.exact !== undefined) return matcher.exact === value;
	const text = Object.entries(matcher).find(
		([key, value]) => key !== "type" && typeof value === "string",
	)?.[1];
	return (
		typeof text !== "string" || value.toLowerCase().includes(text.toLowerCase())
	);
};

const entityText = (entity: any) =>
	[
		entity?.id,
		entity?.apiName,
		entity?.displayMetadata?.displayName,
		entity?.displayMetadata?.description,
	]
		.filter((value) => typeof value === "string")
		.join(" ");

export const matchesEntityClause = (entity: any, clause: Clause | undefined): boolean => {
	if (!clause?.type) return true;
	const value = clause[clause.type] as unknown;
	if (clause.type === "and")
		return (value as Clause[]).every((c) => matchesEntityClause(entity, c));
	if (clause.type === "or")
		return (value as Clause[]).some((c) => matchesEntityClause(entity, c));
	if (clause.type === "not") return !matchesEntityClause(entity, value as Clause);
	if (clause.type === "status") return value === "ACTIVE" || value === "active";
	if (clause.type.endsWith("Rid")) return matchText(value as Matcher, entity.rid);
	if (clause.type.endsWith("Id")) return matchText(value as Matcher, entity.id);
	return matchText(
		typeof value === "string" ? { text: value } : (value as Matcher),
		entityText(entity),
	);
};

const searchCustomEntities = (items: unknown[], body: any) => {
	const rows = items.filter(
		(entity) =>
			(!body?.ontologyRids?.length || body.ontologyRids.includes(ontologyRid)) &&
			matchesEntityClause(entity, body?.clause),
	);
	const offset = Math.max(0, Number(body?.pageToken) || 0);
	const limit = Math.min(500, Math.max(1, Number(body?.pageSizeLimit) || 100));
	return { rows: rows.slice(offset, offset + limit), total: rows.length };
};

export const matchesClause = (
	ot: ReturnType<typeof allObjectTypes>[number],
	clause: Clause | undefined,
): boolean => {
	if (!clause?.type) return true;
	const value = clause[clause.type] as unknown;
	const properties = Object.values(ot.propertyTypes);
	if (clause.type === "and")
		return (value as Clause[]).every((c) => matchesClause(ot, c));
	if (clause.type === "or")
		return (value as Clause[]).some((c) => matchesClause(ot, c));
	if (clause.type === "not") return !matchesClause(ot, value as Clause);
	if (clause.type === "visibility")
		return value === ot.displayMetadata.visibility;
	if (clause.type === "status") return value === "ACTIVE";
	if (clause.type === "propertyTypeTypeClasses") {
		const { kind, name } = value as { kind?: Matcher; name?: Matcher };
		return properties.some((p) =>
			p.typeClasses.some(
				(c) => matchText(kind, c.kind) && matchText(name, c.name),
			),
		);
	}
	if (clause.type === "propertyTypeType") {
		const base = (value as { baseType?: string }).baseType?.toLowerCase();
		return properties.some((p) => p.type.type === base);
	}
	if (clause.type === "objectTypeDisplayName")
		return matchText(value as Matcher, ot.displayMetadata.displayName);
	if (clause.type === "objectTypeId" || clause.type === "objectTypeRid")
		return (
			matchText(value as Matcher, ot.id) || matchText(value as Matcher, ot.rid)
		);
	if (["displayName", "apiName", "searchText", "text"].includes(clause.type))
		return [ot.id, ot.displayMetadata.displayName].some((v) =>
			matchText(
				typeof value === "string"
					? { exact: undefined, text: value }
					: (value as Matcher),
				v,
			),
		);
	if (clause.type === "propertyTypeDisplayName")
		return properties.some((property) =>
			matchText(value as Matcher, property.displayMetadata.displayName),
		);
	return false;
};

type ActionType = ReturnType<typeof allActionTypes>[number];

const actionParameterTypeClasses = (action: ActionType) =>
	Object.values(action.metadata.parameters ?? {}).flatMap(
		(parameter) =>
			(parameter as { displayMetadata?: { typeClasses?: unknown[] } })
				?.displayMetadata?.typeClasses ?? [],
	) as { kind: string; name: string }[];

const matchesActionClause = (
	action: ActionType,
	clause: Clause | undefined,
): boolean => {
	if (!clause?.type) return true;
	const value = clause[clause.type] as unknown;
	if (clause.type === "and")
		return (value as Clause[]).every((c) => matchesActionClause(action, c));
	if (clause.type === "or")
		return (value as Clause[]).some((c) => matchesActionClause(action, c));
	if (clause.type === "not")
		return !matchesActionClause(action, value as Clause);
	if (clause.type === "status") {
		const status = action.metadata.status?.type;
		return value === "ACTIVE" || value === "active" || status === "active";
	}
	if (clause.type === "typeClasses" || clause.type === "parameterTypeClasses") {
		const { kind, name } = value as { kind?: Matcher; name?: Matcher };
		return actionParameterTypeClasses(action).some(
			(c) => matchText(kind, c.kind) && matchText(name, c.name),
		);
	}
	if (clause.type === "actionTypeDisplayName")
		return matchText(
			value as Matcher,
			action.metadata.displayMetadata.displayName,
		);
	if (clause.type.endsWith("Rid")) return matchText(value as Matcher, action.metadata.rid);
	if (clause.type.endsWith("Id") || clause.type === "apiName")
		return matchText(value as Matcher, action.metadata.apiName);
	return true;
};

const branchFromRequest = (request: unknown) => {
	const text = JSON.stringify(request ?? null);
	const version = text.match(
		/ri\.ontology\.main\.ontology-version\.fossantir-\d+-[\w-]+-b\d+/,
	)?.[0];
	if (version) return branchByVersion(version);
	return allBranches().find(
		(branch) => branch.status === "active" && text.includes(branch.rid),
	);
};

type Json = Record<string, any>;

const requestRids = (request: Json): string[] => {
	const direct = request?.entityRids ?? request?.ontologyEntityRids ?? (request?.entityRid ? [request.entityRid] : []);
	return Array.isArray(direct) ? direct.flatMap((item: Json | string) => typeof item === "string" ? [item] : typeof item?.rid === "string" ? [item.rid] : typeof item?.[item?.type] === "string" ? [item[item.type]] : []) : [];
};

const historyPage = <T>(items: T[], request: Json) => {
	const offset = Math.max(0, Number(request?.pageToken) || 0);
	const end = offset + Math.min(500, Math.max(1, Number(request?.limit) || 100));
	return { items: items.slice(offset, end), nextPageToken: end < items.length ? String(end) : null };
};

const trashResult = async (request: Json, trash: boolean) => {
	const rids = requestRids(request);
	for (const rid of rids) trash ? trashedRids.add(rid) : trashedRids.delete(rid);
	await kvSet("compass", "trash", [...trashedRids]);
	if (trash) return json({ outcomes: [{ type: "nonDefaultBranchEntityTrashedInPlace", nonDefaultBranchEntityTrashedInPlace: { entityRids: rids, cascadeModifiedEntities: [] } }] });
	return json({ outcomes: [{ type: "untrashedOnExistingBranch", untrashedOnExistingBranch: { entityRids: rids } }] });
};

const updateEntityTags = async (request: Json) => {
	const results: Record<string, unknown> = {};
	for (const [rid, diff] of Object.entries(request?.operations ?? {})) {
		const tags = new Set(compassState.tagged[rid] ?? []);
		for (const [tag, operation] of Object.entries(diff as Record<string, unknown>)) {
			if (operation === "ADD" && compassState.tags.some((item) => item.rid === tag)) tags.add(tag);
			if (operation === "REMOVE") tags.delete(tag);
		}
		compassState.tagged[rid] = [...tags];
		results[rid] = { tagSet: [...tags] };
	}
	await saveCompassState();
	return json({ results });
};

const uniquenessResult = async (request: Json) => {
	const existing = new Set([
		...allObjectTypes().flatMap((item) => [item.id, item.apiName]),
		...allLinkTypes().flatMap((item: Json) => [item.id, item.apiName]),
		...allActionTypes().flatMap((item) => [item.metadata?.apiName]),
	].filter(Boolean));
	const identifiers: Array<string | Json> = request?.uniqueIdentifiers ?? request?.identifiers ?? request?.apiNames ?? [];
	const conflicts = identifiers.filter((identifier) => existing.has(typeof identifier === "string" ? identifier : identifier?.value ?? identifier?.apiName));
	return json({ existingUniqueIdentifiers: conflicts, conflicts });
};

const missingBranch = (ontologyBranchRid: string) =>
	resourceNotFound("OntologyBranch:NotFound", { ontologyBranchRid });

const mutatesOntology = (method: string, rest: string) => {
	if (method !== "POST" && method !== "PUT") return false;
	if (/^\/ontology\/v2\/(create|modify|modify\/uninstall-product|trash|untrash|updateEntityCompassTags)$/.test(rest)) return true;
	if (rest === "/ontology/ontology/modify") return true;
	if (/^\/ontology\/branch\/(?:[^/]+\/createBranch|service-branch\/(?:create|merge)\/.+|setLock\/.+|setBranchOrganizationMarkings|[^/]+\/discardChangesV2|[^/]+\/[^/]+\/discardChanges)$/.test(rest)) return true;
	return /^\/ontology\/approvals\/experimental\/.+\/(createBranch|modifyBranch)$/.test(rest);
};

const actionTypesOf = (objectTypeId: string) =>
	allActionTypes().filter((action: Json) => {
		const builtIn = builtInActionObjectType(action.metadata.rid);
		const rules: Json[] = action.actionTypeLogic?.logic?.rules ?? [];
		const parameters: Json[] = Object.values(action.metadata.parameters ?? {});
		return [
			builtIn,
			...rules.map((rule) => rule[rule.type]?.objectTypeId),
			...parameters.map(({ type }) => type?.[type?.type]?.objectTypeId),
		].some((id) => typeof id === "string" && canonicalObjectTypeId(id) === objectTypeId);
	});

const svc: Service = {
	name: "ontology-metadata",
	prefix: PREFIX,
	handle: async (ctx) => {
		const { path, method, body } = ctx;
		const rest = path.slice(PREFIX.length);
		if (mutatesOntology(method, rest) && !(await can(currentUser().id, ontologyRid, "ontology:edit")))
			return permissionDenied();
		if (rest.startsWith("/schemamigrations/load/")) {
			const result = await schemaMigrations.handle({ ...ctx, path: `/ai-fde/api${rest}` });
			if (result) return result;
		}
		const organizations = await actionTypeOrganizations(ctx, rest);
		if (organizations) return organizations;
		const readsBranch =
			(method === "POST" || method === "PUT") &&
			!rest.startsWith("/ontology/branch/") &&
			rest !== "/ontology/ontology/modify" &&
			rest !== "/ontology/v2/modify" &&
			rest !== "/ontology/v2/modify/dry-run";
		if (!readsBranch) return handleRequest(ctx);
		const branch = branchFromRequest(await body());
		return withBranchView(branch, () => handleRequest(ctx));
	},
};

const handleRequest: Service["handle"] = async (ctx) => {
		const { path, method, body } = ctx;
		const rest = path.slice(PREFIX.length);
		const search = await ontologyMetadataSearch(ctx, rest);
		if (search) return search;
		const view = await readableEntities();
		if (method === "GET" && rest === "/ontology/featureConfigurations") {
			const stored = await kvGet<{ allowGothamTypeMappingUsage?: boolean }>("fossantir", "ontology-feature-configurations");
			return json({ allowGothamTypeMappingUsage: stored?.allowGothamTypeMappingUsage ?? false });
		}
		if (method === "GET" && /^\/ontology\/ontology\/[^/]+\/organizationRids$/.test(rest)) {
			const rid = decodeURIComponent(rest.split("/")[3]);
			await refreshBranches();
			return json(rid === ontologyRid ? [...new Set([org.rid, ...allBranches().filter((branch) => branch.status === "active").flatMap((branch) => branch.organizationMarkings)])] : []);
		}
		if (method === "GET" && rest.startsWith("/permissions/ontology/"))
			return json({
				canCreateActionTypes: true,
				canCreateLinkTypes: true,
				canCreateObjectTypes: true,
				canCreateRuleSets: true,
				canCreateWorkflows: true,
				canUseNotificationsWithActionType: true,
				canCreateSharedPropertyTypes: true,
				canCreateInterfaceTypes: true,
				canCreateTypeGroups: true,
				canUpdateOntology: true,
				canDeleteOntology: true,
			});
		if (method === "GET" && /^\/ontology\/branch\/global\/[^/]+$/.test(rest)) {
			await refreshBranches();
			const globalBranchRid = decodeURIComponent(rest.split("/").at(-1)!);
			return json({ ontologyBranchRid: allBranches().find((branch) => branch.globalBranchRid === globalBranchRid)?.rid ?? null });
		}
		if (method !== "POST" && method !== "PUT") return undefined;
		if (rest === "/experimental/getObjectDbs") return json({ objectDbs: [] });
		if (rest === "/entityMetadata/load") {
			const request = await body();
			return json({
				objectTypes: (request?.objectTypes ?? []).map(
					(ref: { objectTypeRid: string }) => ({
						objectTypeRid: ref.objectTypeRid,
						objectTypeEntityMetadata: {
							arePatchesEnabled: isEditable(
								view.objectType(ref.objectTypeRid)?.datasetRid ?? "",
							),
							...entityBackend(
								hasDerivedFields(
									view.objectType(ref.objectTypeRid)?.id ?? "",
								),
							),
							editsResolutionStrategies: { strategies: {} },
						},
					}),
				),
				linkTypes: (request?.linkTypes ?? []).map(
					(ref: { linkTypeRid: string }) => ({
						linkTypeRid: ref.linkTypeRid,
						linkTypeEntityMetadata: {
							arePatchesEnabled: false,
							targetStorageBackend: {
								type: "objectStorageV1",
								objectStorageV1: {},
							},
							editsResolutionStrategies: { strategies: {} },
						},
					}),
				),
			});
		}

		if (
			rest === "/permissions/objectTypes" ||
			rest === "/permissions/linkTypes" ||
			rest === "/permissions/actionTypes"
		) {
			const request = await body();
			const kind = rest.endsWith("objectTypes")
				? "objectType"
				: rest.endsWith("linkTypes")
					? "linkType"
					: "actionType";
			return json({
				[`${kind}Permissions`]: Object.fromEntries(
					(request?.[`${kind}Rids`] ?? []).map((rid: string) => [
						rid,
						{
							canView: true,
							canEdit: true,
							canDelete: true,
							canAddDatasources: true,
							canUpdateRoles: false,
							datasourcePermissions: {},
							propertySecurityGroupPermissions: {},
							objectEditPolicyPermissions: {
								canCreate: true,
								canEdit: true,
								canDelete: true,
							},
							permissionModel: { type: "editRestricted", editRestricted: {} },
						},
					]),
				),
			});
		}

		if (/^\/ontology\/v2\/[^/]+\/modification\/history$/.test(rest)) {
			const request = await body();
			const { items, nextPageToken } = historyPage(rest.split("/")[3] === ontologyRid ? await ontologyModificationHistory(request?.ontologyBranchRid) : [], request);
			return json({ modificationPageItems: items, nextPageToken });
		}
		if (/^\/ontology\/v2\/[^/]+\/modification\/history\/entity$/.test(rest)) {
			const request = await body();
			const rids = requestRids(request);
			return json({
				entityModificationPageItems: (await Promise.all(rids.map(entityModificationHistory))).flat(),
				entityMetadataModificationPageItems: [], nextPageToken: null, entityMetadataNextPageToken: null,
			});
		}
		if (rest === "/ontology/v2/modification/history/entity") {
			const request = await body();
			const wanted = request?.modificationHistoryTypes ?? [];
			const [rid] = !wanted.length || wanted.includes("ENTITY") ? requestRids(request) : [];
			const { items, nextPageToken } = historyPage(rid ? await entityModificationHistory(rid, request?.ontologyBranchRid) : [], request);
			return json({ entityModificationPageItems: items, entityMetadataModificationPageItems: [], nextPageToken, entityMetadataNextPageToken: null });
		}
		if (
			rest === "/schemamigrations/load/interfacetype/objecttype/statuses" ||
			rest === "/schemamigrations/load/objecttype" ||
			rest === "/schemamigrations/load/objecttypes"
		)
			return json({ statuses: [], migrations: {} });

		if (rest === "/organization/getSettings/user")
			return json({ usage: { usageEnabled: false } });
		if (rest === "/ontology/v2/load/all") return json({ ontologies: await visibleOntologyRecords(ontologyInformation) });
		if (rest === "/ontology/v2/load/bulk") {
			const request = await body();
			const rids = request?.ontologyRids ?? [];
			const records = await visibleOntologyRecords(ontologyInformation);
			return json({ ontologies: Object.fromEntries(rids.filter((rid: string) => records[rid]).map((rid: string) => [rid, records[rid]])) });
		}
		if (rest === "/ontology/v2/load") {
			const request = await body();
			const records = await visibleOntologyRecords(ontologyInformation);
			const record = records[request?.ontologyRid ?? ontologyRid];
			return record ? json(record) : json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
		}
		if (rest === "/ontology/v2/create") {
			const record = await createOntologyRecord((await body()) ?? {});
			return json({ ontologyRid: record.ontologyRid, ontology: record });
		}
		const updateOntologyMatch = rest.match(/^\/ontology\/v2\/update\/([^/]+)$/);
		if (updateOntologyMatch) {
			const updated = await updateOntologyRecord(decodeURIComponent(updateOntologyMatch[1]), (await body()) ?? {}, ontologyInformation).catch((error) => {
				if (error instanceof OntologyGrantError) return error;
				throw error;
			});
			if (updated instanceof OntologyGrantError) return invalidArgument("Default:InvalidArgument", { message: updated.message });
			return updated ? json(updated) : json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
		}
		const deleteOntologyMatch = rest.match(/^\/ontology\/v2\/delete\/([^/]+)$/);
		if (deleteOntologyMatch) return json({ deleted: await deleteOntologyRecord(decodeURIComponent(deleteOntologyMatch[1])) });

		if (rest.startsWith("/ontology/branch/")) {
			await refreshBranches();
			const request = method === "POST" || method === "PUT" ? await body() : {};
			const segments = rest.split("/").slice(3);
			const loaded = (rid: string) => {
				const branch = branchOf(rid);
				return branch ? branchEntity(branch) : masterEntity();
			};
			const reply = (entity: ReturnType<typeof loaded>) =>
				json({ ...entity, ontologyBranch: entity });
			if (segments[0] === "load" && segments[1] === "version") {
				const found = branchByVersion(request?.ontologyVersion);
				return reply(found ? branchEntity(found) : masterEntity());
			}
			if (segments[0] === "load" && segments[1] === "proposalV2") {
				const branch = branchByChangeProposalTaskRid(segments[2]);
				return reply(branch ? branchEntity(branch) : masterEntity());
			}
			if (segments[0] === "load" && segments[2] === "markings") {
				const branch = branchOf(segments[1]);
				return json({
					organizationMarkings: branch?.organizationMarkings ?? [],
					branchMarkings: branch?.branchMarkings ?? [],
				});
			}
			if (segments[0] === "load" && segments.length === 2)
				return reply(loaded(segments[1]));
			if (segments[0] === "bulk-load") {
				const rids: string[] =
					request?.ontologyBranchRids ?? request?.branchRids ?? [masterBranchRid];
				return json({
					ontologyBranches: Object.fromEntries(
						rids.map((rid) => [rid, loaded(rid)]),
					),
				});
			}
			if (segments[1] === "createBranch") {
				const branch = await createBranch(request ?? {});
				await linkChangeProposalTask(branch);
				return json({
					ontologyBranch: branchEntity(branch),
					ontologyBranchRid: branch.rid,
				});
			}
			if (segments[0] === "service-branch" && segments[1] === "create" && segments.length === 3 && method === "PUT") {
				if (segments[2] !== ontologyRid) return resourceNotFound();
				const branch = await createBranch({
					...request,
					displayName: request?.displayName ?? "Service branch",
				});
				return json({
					ontologyBranch: branchEntity(branch),
					ontologyBranchRid: branch.rid,
				});
			}
			if (segments[0] === "service-branch" && segments[1] === "merge") {
				if (!branchOf(segments[2])) return missingBranch(segments[2]);
				const branch = await mergeBranch(segments[2]);
				return json({ ontologyBranch: branch ? branchEntity(branch) : null });
			}
			if (segments[0] === "setLock") {
				if (!branchOf(segments[1])) return missingBranch(segments[1]);
				const branch = await updateBranch(segments[1], {
					locked: typeof request === "boolean" ? request : request?.isLocked ?? request?.locked ?? true,
				});
				return json({ ontologyBranch: branch ? branchEntity(branch) : null });
			}
			if (segments[0] === "setBranchOrganizationMarkings") {
				const rids = Object.keys(
					request?.organizationRidByOntologyBranchRid ?? {
						[String(request?.ontologyBranchRid)]: null,
					},
				);
				const unknown = rids.find((rid) => !branchOf(rid));
				if (unknown) return missingBranch(unknown);
				if (request?.organizationRidByOntologyBranchRid) {
					for (const [rid, organizationRid] of Object.entries(request.organizationRidByOntologyBranchRid))
						await updateBranch(rid, { organizationMarkings: [String(organizationRid)] });
					return json({});
				}
				const branch = await updateBranch(request?.ontologyBranchRid, {
					organizationMarkings: request?.organizationMarkings ?? [],
					branchMarkings: request?.branchMarkings ?? [],
				});
				return json({ ontologyBranch: branch ? branchEntity(branch) : null });
			}
			const target = segments.find((segment) => branchOf(segment));
			if (segments.at(-1) === "findConflicts") {
				const found = target ? branchConflicts(target) : [];
				const grouped: Record<string, string[]> = {};
				for (const conflict of found) {
					grouped[conflict.entityType] ??= [];
					grouped[conflict.entityType].push(conflict.entityRid);
				}
				return json({
					conflictingEntities: grouped,
					conflicts: found,
				});
			}
			if (segments.at(-1) === "validate") {
				if (!target) return json({ errorName: "OntologyBranch:NotFound", errorCode: "NOT_FOUND" }, { status: 404 });
				return json({ validationErrors: branchConflicts(target).map((conflict) => ({
					type: "conflict", conflict,
				})) });
			}
			if (segments.at(-1) === "dry-run") {
				if (!target) return missingBranch(segments[0]);
				const found = branchConflicts(target);
				if (!found.length)
					return json({ status: { type: "success", success: {} } });
				return json({
					status: {
						type: "failure",
						failure: {
							errors: found.map((conflict) => ({
								errorType: { type: "conflict", conflict: {} },
								invalidEntities: [
									{
										type: conflict.entityType,
										[conflict.entityType]: {
											identifier: {
												type: "rid",
												rid: conflict.entityRid,
												[`${conflict.entityType}Rid`]: conflict.entityRid,
											},
										},
									},
								],
							})),
						},
					},
				});
			}
			if (segments.includes("discardChanges") || segments.at(-1) === "discardChangesV2") {
				if (!target)
					return missingBranch(segments[segments.at(-1) === "discardChanges" ? 1 : 0]);
				await discardBranchChanges(target);
				return json({ type: "success", success: {} });
			}
			return json({ ontologyBranch: masterEntity() });
		}

		if (rest.startsWith("/ontology/approvals/experimental/")) {
			const request = method === "POST" || method === "PUT" ? await body() : {};
			const segments = rest.split("/").slice(4);
			if (segments[0] === "ontology" && segments[2] === "loadBranchWithProposal") {
				const branch = branchOf(request?.ontologyBranchRid);
				return json({
					ontologyBranchWithProposal: branch
						? proposalLoadEntity(branch)
						: masterProposalLoadEntity(),
				});
			}
			if (segments[1] === "loadAllBranchesWithProposal") {
				return json({
					ontologyBranchesWithProposal: allBranches()
						.filter((branch) => branch.status === "active")
						.map((branch) => proposalLoadEntity(branch)),
				});
			}
			if (segments[1] === "createBranch") {
				const branch = await createBranch(request ?? {});
				await linkChangeProposalTask(branch);
				return json({ ontologyBranchWithProposal: proposalLoadEntity(branch) });
			}
			const modifiesBranch = segments[0] === "ontology" && segments[2] === "modifyBranch";
			if (modifiesBranch || segments[1] === "modifyBranch") {
				const change: Record<string, unknown> = {};
				if (request?.displayName !== undefined) change.displayName = request.displayName;
				if (request?.description !== undefined) change.description = request.description;
				if (request?.datasourceBranchId !== undefined)
					change.datasourceBranchId = request.datasourceBranchId;
				const branch = await updateBranch(request?.rid ?? request?.ontologyBranchRid, change);
				if (!branch && modifiesBranch)
					return json({ errorCode: "NOT_FOUND", errorName: "OntologyBranch:NotFound" }, { status: 404 });
				return json({ ontologyBranchWithProposal: branch ? proposalLoadEntity(branch) : masterProposalLoadEntity() });
			}
			return json({});
		}

		if (rest === "/ontology/v2/modify/dry-run" && method === "POST") {
			const request = await body();
			return json(previewOntologyModification(request?.modificationRequest ?? request ?? {}));
		}
		if (rest === "/ontology/v2/modify/uninstall-product" && method === "POST") {
			const request = (await body()) ?? {};
			const creates = Object.keys(request).some((key) => /ToCreate|ToUpdate/.test(key) && Object.keys(request[key] ?? {}).length);
			const unions = [request.objectTypes, request.linkTypes].flatMap((items) => Object.values(items ?? {}) as Json[]);
			if (creates || unions.some((item) => item?.type !== "delete"))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { reason: "product uninstall only deletes entities" } }, 400);
			return json(await modifyOntology(request));
		}
		if (rest === "/ontology/v2/trash" && method === "POST") return trashResult(await body(), true);
		if (rest === "/ontology/v2/untrash" && method === "POST") return trashResult(await body(), false);
		if (rest === "/ontology/v2/updateEntityCompassTags" && method === "PUT") return updateEntityTags(await body());
		if (/^\/ontology\/v2\/[^/]+\/modification\/check-uniqueness$/.test(rest) && method === "POST") return uniquenessResult(await body());
		if (
			(rest === "/ontology/v2/modify" || rest === "/ontology/ontology/modify") &&
			method === "POST"
		) {
			const request = (await body()) ?? {};
			const savesRuleSets = rest === "/ontology/v2/modify";
			const rulesChanged = savesRuleSets && (
				Object.keys(request.ruleSetsToCreate ?? {}).length ||
				Object.keys(request.ruleSetsToUpdate ?? {}).length ||
				(request.ruleSetsToDelete ?? []).length
			);
			if (rulesChanged && request.ontologyBranchRid && request.ontologyBranchRid !== masterBranchRid)
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message: "branch-scoped rule set edits are not supported" } }, 400);
			const result = await modifyOntology(request);
			if (savesRuleSets) await saveOntologyRuleSets(request);
			return json(result);
		}
		if (/^\/ontology\/v2\/[^/]+\/diff$/.test(rest) && method === "POST") {
			const request = (await body()) ?? {};
			return json({
				diff: diffBetween(
					request.baseOntologyVersion,
					request.newOntologyVersion,
				),
			});
		}

		if (rest === "/ontology/ontology/actionTypesForObjectType") {
			const request = await body();
			const objectType = view.objectType(request?.objectType ?? "");
			const actions = objectType
				? actionTypesOf(objectType.id)
				: [];
			const offset = Math.max(0, Number(request?.pageToken) || 0);
			const size = Math.min(100, Math.max(1, Number(request?.pageSize) || 100));
			return json({
				actionTypes: actions.slice(offset, offset + size),
				nextPageToken:
					offset + size < actions.length ? String(offset + size) : null,
			});
		}

		if (rest === "/ontology/entityDelegateDataset" || rest === "/ontology/entityQueryableSource") {
			const request = await body();
			const ref = request?.objectTypeRid ?? request?.objectTypeId ?? request?.entityRid ?? idOf(request?.entity ?? request?.objectType);
			const object = view.objectType(ref ?? "");
			const datasourceRid = request?.datasourceRid ?? request?.datasourceBackingRid;
			const byDatasource = datasourceRid ? view.objectTypes().find((item) => item.datasetRid === datasourceRid) : undefined;
			const found = object ?? byDatasource;
			if (rest.endsWith("entityDelegateDataset")) return json({ datasetRid: found?.datasetRid ?? null, objectTypeRid: found?.rid ?? null });
			return json({ queryableSource: found ? { type: "dataset", dataset: { datasetRid: found.datasetRid, branchId: "master", objectTypeRid: found.rid } } : null });
		}

		if (rest === "/ontology/ontology/ontologies/load/all")
			return json({ ontologies: { [ontologyRid]: await loadOntologyInformation() } });

		if (rest === "/ontology/ontology/ontologies/load") {
			const request = await body();
			if (request?.ontologyRid && request.ontologyRid !== ontologyRid) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
			return json(await loadOntologyInformation());
		}

		if (rest === "/ontology/ontology/ontologies/load/bulk") {
			const req = (await body()) as { ontologyRids?: string[] };
			const rids =
				Array.isArray(req?.ontologyRids) && req.ontologyRids.length
					? req.ontologyRids
					: [ontologyRid];
			const ontologies: Record<string, unknown> = {};
			for (const rid of rids)
				if (rid === ontologyRid) ontologies[rid] = await loadOntologyInformation();
			return json({ ontologies });
		}

		if (rest === "/ontology/ontology/bulkLoadEntitiesByDatasources") {
			const request = await body();
			if (!Array.isArray(request?.datasourceBackingRids))
				return json(resolveEntities(request ?? {}, view));
			const objects = view.objectTypes();
			return json({ entities: request.datasourceBackingRids.map((rid: string) => objects.filter((object) => object.datasetRid === rid).map((object) => ({ type: "objectType", objectType: objectTypeEntry(object) }))) });
		}
		if (
			rest === "/ontology/ontology/bulkLoadEntities" ||
			rest === "/ontology/ontology/loadMergedRebaseState" ||
			rest === "/ontology/ontology/loadEntities"
		) {
			const req = (await body()) as {
				objectTypes?: unknown[];
				linkTypes?: unknown[];
			};
			return json(resolveEntities(req ?? {}, view));
		}

		if (rest === "/ontology/ontology/load") {
			const req = (await body()) as {
				objectTypes?: unknown[];
				linkTypes?: unknown[];
			};
			const empty = !req?.objectTypes?.length && !req?.linkTypes?.length;
			const entities = resolveEntities(empty ? {} : req, view);
			return json({ ...ontologyInformation, ...entities });
		}

		if (
			rest === "/ontology/ontology/load/all" ||
			rest === "/ontology/ontology/load/allEntities"
		)
			return json({ ...ontologyInformation, ...resolveEntities({}, view) });

		if (rest.endsWith("/loadAllObjectTypes")) {
			const request = await body();
			const objects = view.objectTypes();
			const offset = Math.max(0, Number(request?.pageToken) || 0);
			const size = Math.min(500, Math.max(1, Number(request?.pageSize ?? request?.pageSizeLimit) || 500));
			return json({ objectTypes: objects.slice(offset, offset + size).map(objectTypeEntry), nextPageToken: offset + size < objects.length ? String(offset + size) : null });
		}

		if (rest === "/ontology/search/v0/objectTypes")
			return json({ objectTypes: view.objectTypes(), nextPageToken: null });

		if (rest === "/ontology/search/v0/searchTypeGroups") {
			const result = searchCustomEntities(customTypeGroups(), await body());
			return json({
				typeGroups: result.rows.map((typeGroup) => ({
					typeGroupRid: typeGroup.rid,
					typeGroup,
					ontologyRid,
					ontologyVersion: versionRid(),
				})),
				totalResults: result.total,
				nextPageToken: null,
			});
		}

		if (rest === "/ontology/search/v0/searchSharedPropertyTypes") {
			const result = searchCustomEntities(customSharedPropertyTypes(), await body());
			return json({
				sharedPropertyTypes: result.rows.map((sharedPropertyType) => ({
					sharedPropertyType,
					ontologyRid,
					ontologyVersion: versionRid(),
				})),
				totalResults: result.total,
				nextPageToken: null,
			});
		}

		if (rest === "/ontology/search/v0/searchInterfaceTypes") {
			const result = searchCustomEntities(customInterfaceTypes(), await body());
			return json({
				interfaceTypes: result.rows.map((interfaceType) => ({
					interfaceType,
					ontologyRid,
					ontologyVersion: versionRid(),
				})),
				totalResults: result.total,
				nextPageToken: null,
			});
		}

		if (rest === "/ontology/search/v0/searchLinkTypes") {
			const request = await body();
			const rows = view.linkTypes().filter((linkType) =>
				matchesEntityClause(linkType, request?.clause),
			);
			return json({
				linkTypes: rows.map((linkType) => ({
					linkType,
					ontologyRid,
					ontologyVersion: versionRid(),
				})),
				totalResults: rows.length,
				nextPageToken: null,
			});
		}

		if (rest === "/ontology/search/v0/searchTitleInCombinedEntityType")
			return json({ results: [], totalResults: 0, nextPageToken: null });

		if (rest === "/ontology/search/v0/searchObjectTypes") {
			const request = await body();
			const included: string[] = request?.includedObjectTypeRids ?? [];
			const excluded: string[] = request?.excludedObjectTypeRids ?? [];
			const rows = view.objectTypes().filter(
				(ot) =>
					(!included.length || included.includes(ot.rid)) &&
					!excluded.includes(ot.rid) &&
					(!request?.ontologyRids?.length ||
						request.ontologyRids.includes(ontologyRid)) &&
					matchesClause(ot, request?.clause),
			);
			rows.sort(
				(a, b) =>
					a.displayMetadata.displayName.localeCompare(
						b.displayMetadata.displayName,
					) * (request?.sort?.order === "DESCENDING" ? -1 : 1),
			);
			const offset = Math.max(0, Number(request?.pageToken) || 0);
			const limit = Math.min(
				500,
				Math.max(1, Number(request?.pageSizeLimit) || 100),
			);
			const hits = rows.slice(offset, offset + limit).map((objectType) => ({
				objectType,
				ontologyRid,
				ontologyVersion: versionRid(),
			}));
			return json({
				objectTypes: hits,
				totalResults: rows.length,
				nextPageToken:
					offset + limit < rows.length ? String(offset + limit) : null,
			});
		}

		if (rest === "/ontology/search/v0/searchActionTypes") {
			const request = await body();
			const included: string[] = request?.includedActionTypeRids ?? [];
			const excluded: string[] = request?.excludedActionTypeRids ?? [];
			const actions = view.actionTypes().filter(
				(actionType) =>
					(!included.length || included.includes(actionType.metadata.rid)) &&
					!excluded.includes(actionType.metadata.rid) &&
					(!request?.ontologyRids?.length ||
						request.ontologyRids.includes(ontologyRid)) &&
					matchesActionClause(actionType, request?.clause),
			);
			const offset = Math.max(0, Number(request?.pageToken) || 0);
			const limit = Math.min(
				500,
				Math.max(1, Number(request?.pageSizeLimit) || 100),
			);
			const hits = actions.slice(offset, offset + limit);
			return json({
				actionTypes: hits.map((actionType) => ({
					actionType,
					ontologyRid,
					ontologyVersion: versionRid(),
				})),
				totalResults: actions.length,
				nextPageToken:
					offset + limit < actions.length ? String(offset + limit) : null,
			});
		}

		if (rest === "/ontology/ontology/load/objectTypesForInterfaceTypes") {
			const request = await body();
			const found = objectTypesByInterface();
			return json({
				objectTypeRidsByInterfaceTypeRid: Object.fromEntries(
					((request?.interfaceTypeRids ?? []) as string[]).map((rid) => [
						rid,
						found[rid] ?? [],
					]),
				),
			});
		}
		if (rest === "/ontology/ontology/load/objectTypesForSharedPropertyTypes") {
			const request = await body();
			const found = objectTypesBySharedProperty();
			return json({
				objectTypeRidsBySharedPropertyTypeRid: Object.fromEntries(
					((request?.sharedPropertyTypeRids ?? []) as string[]).map((rid) => [
						rid,
						found[rid] ?? [],
					]),
				),
			});
		}
		if (rest === "/ontology/ontology/load/objectTypesForTypeGroups") {
			const request = await body();
			const found = objectTypesByTypeGroup();
			return json({
				objectTypeRidsByTypeGroupRids: Object.fromEntries(
					((request?.typeGroupRids ?? []) as string[]).map((rid) => [
						rid,
						found[rid] ?? [],
					]),
				),
			});
		}
		if (rest === "/ontology/ontology/load/entitiesForTypeGroups") {
			await refreshBranches();
			const request = await body();
			const found = objectTypesByTypeGroup();
			return json({
				ontologyEntitiesByTypeGroupRids: Object.fromEntries(
					((request?.typeGroupRids ?? []) as string[]).map((rid) => [
						rid,
						{
							objectTypeRids: found[rid] ?? [],
							linkTypeRids: [],
							actionTypeRids: [],
						},
					]),
				),
			});
		}
		const pagedCustom = rest.match(
			/^\/ontology\/ontology\/load\/[^/]+\/[^/]+\/loadAll(InterfaceTypes|SharedPropertyTypes|TypeGroups)$/,
		);
		if (pagedCustom) {
			await refreshBranches();
			const request = await body();
			const [key, items, wrap] =
				pagedCustom[1] === "InterfaceTypes"
					? ["interfaceTypes", customInterfaceTypes(), "interfaceType"]
					: pagedCustom[1] === "SharedPropertyTypes"
						? [
								"sharedPropertyTypes",
								customSharedPropertyTypes(),
								"sharedPropertyType",
							]
						: ["typeGroups", customTypeGroups(), "typeGroup"];
			const offset = Math.max(0, Number(request?.pageToken) || 0);
			const size = Math.min(
				500,
				Math.max(1, Number(request?.pageSize ?? request?.pageSizeLimit) || 500),
			);
			return json({
				[key as string]: (items as unknown[])
					.slice(offset, offset + size)
					.map((item) => ({ [wrap as string]: item })),
				nextPageToken:
					offset + size < (items as unknown[]).length
						? String(offset + size)
						: null,
			});
		}
		if (
			rest === "/ontology/ontology/actionTypesForInterfaceType" ||
			rest === "/ontology/ontology/actionTypesForInterfaceTypes"
		) {
			await refreshBranches();
			const request = await body();
			const byInterface = objectTypesByInterface();
			const rids: string[] = request?.interfaceTypeRids ?? (request?.interfaceTypeRid ? [request.interfaceTypeRid] : []);
			const map = Object.fromEntries(rids.map((rid) => [rid, [...new Set((byInterface[rid] ?? []).flatMap((objectRid) => actionTypesOf(canonicalObjectTypeId(objectRid)).map((action) => action.metadata.rid)))]]));
			return json({ actionTypeRidsByInterfaceTypeRid: map, actionTypeRids: map[request?.interfaceTypeRid] ?? [] });
		}
		if (rest === "/ontology/ontology/ontologies/resolveOntologyRidsByApiNames") {
			const request = await body();
			const information = await loadOntologyInformation();
			return json({
				ontologyRidsByApiName: Object.fromEntries(
					((request?.apiNames ?? []) as string[])
						.filter((name) => name === information.apiName)
						.map((name) => [name, ontologyRid]),
				),
			});
		}
		if (
			rest.startsWith("/ontology/ontology/load/") &&
			rest.endsWith("/summary")
		) {
			return json({
				objectTypes: {
					visibleObjectTypes: view.objectTypes().length,
					maxVectorDimensionality: 8192,
				},
				linkTypes: { visibleEntities: view.linkTypes().length },
				actionTypes: { visibleEntities: view.actionTypes().length },
				sharedProperties: {
					visibleEntities: customSharedPropertyTypes().length,
				},
				interfaces: { visibleEntities: customInterfaceTypes().length },
				typeGroups: { visibleEntities: customTypeGroups().length },
				objectTypeCount: view.objectTypes().length,
				linkTypeCount: view.linkTypes().length,
				actionTypeCount: view.actionTypes().length,
				sharedPropertyTypeCount: customSharedPropertyTypes().length,
				interfaceTypeCount: customInterfaceTypes().length,
				typeGroupCount: customTypeGroups().length,
				ontologyRid,
			});
		}

		if (rest === "/ontology/ontology/getOntologyRidsForEntities") {
			const req = (await body()) as { entityRids?: string[] };
			const map: Record<string, string> = {};
			const known = new Set([...view.objectTypes().map((item) => item.rid), ...view.linkTypes().map((item) => (item as { rid: string }).rid), ...view.actionTypes().map((item) => item.metadata.rid), ...customInterfaceTypes().map((item) => item.rid), ...customSharedPropertyTypes().map((item) => item.rid), ...customTypeGroups().map((item) => item.rid)]);
			for (const e of req?.entityRids ?? []) if (known.has(e)) map[e] = ontologyRid;
			return json({ ontologyRids: map });
		}

		if (rest === "/ontology/getLinkMetadataForObjectTypes") {
			const request = await body();
			const requested = new Set<string>([
				...(Array.isArray(request?.objectTypes) ? request.objectTypes : []),
				...(Array.isArray(request?.objectTypeRids) ? request.objectTypeRids : []),
				...Object.keys(request?.objectTypeVersions ?? {}),
				...Object.keys(request?.objectTypeBranches ?? {}),
			]);
			const links = view.linkTypes() as Array<{ definition: { oneToMany?: { objectTypeRidOneSide: string; objectTypeRidManySide: string } } }>;
			const byObject = Object.fromEntries([...requested].map((rid) => {
				const object = view.objectType(rid);
				const related = links.filter((link) => object && [link.definition.oneToMany?.objectTypeRidOneSide, link.definition.oneToMany?.objectTypeRidManySide].includes(object.rid));
				return [rid, related.map((link) => ({ type: "linkType", linkType: link }))];
			}));
			const versionedRequest = !Array.isArray(request?.objectTypes) &&
				(request?.objectTypeVersions !== undefined || request?.objectTypeBranches !== undefined);
			const linkMetadata = versionedRequest
				? Object.fromEntries([...requested].map((rid) => [rid, { linkTypes: [], links: [] }]))
				: byObject;
			return json({ links: byObject, linkMetadata });
		}

		if (
			rest === "/ontology/linkTypesForObjectTypes" ||
			rest === "/ontology/linkTypesForObjectTypesV2"
		) {
			const request = await body();
			const requested = new Set([
				...Object.keys(request?.objectTypeVersions ?? {}),
				...Object.keys(request?.objectTypeBranches ?? {}),
			]);
			const links = view.linkTypes() as Array<{
				definition: {
					type: string;
					oneToMany?: {
						objectTypeRidOneSide: string;
						objectTypeRidManySide: string;
					};
				};
			}>;
			return json({
				linkTypes: Object.fromEntries(
					[...requested].flatMap((rid) => {
						const object = view.objectType(rid);
						if (!object) return [];
						return [
							[
								rid,
								links.filter((link) => {
									const sides = link.definition.oneToMany;
									return (
										sides?.objectTypeRidOneSide === object.rid ||
										sides?.objectTypeRidManySide === object.rid
									);
								}),
							],
						];
					}),
				),
			});
		}

		if (rest === "/ontology/relationsForObjectTypes") {
			const request = await body();
			const available = new Set(
				view.linkTypes().map((link) => (link as { id: string }).id),
			);
			return json({
				bidirectionalRelations: Object.fromEntries(
					Object.keys(request?.partialObjectTypeVersions ?? {}).map((id) => [
						id,
						linkSpecs()
							.filter(
								(spec) =>
									available.has(spec.id) &&
									(spec.oneSide === id || spec.manySide === id),
							)
							.map((spec) => ({
								id: spec.id,
								sourceObjectTypeId: spec.oneSide,
								targetObjectTypeId: spec.manySide,
								definition: {
									type: "singleKey",
									singleKey: {
										primaryKeyObjectTypeId: spec.oneSide,
										foreignKeyPropertyId: spec.manyKey,
									},
								},
							})),
					]),
				),
			});
		}

		if (
			rest === "/ontology/ontology/load/datasources" ||
			rest === "/ontology/ontology/load/datasourcesV2"
		) {
			const request = await body();
			const linkTypes = view.linkTypes();
			return json({
				linkTypes: Object.fromEntries(
					Object.keys(request?.linkTypes ?? {}).flatMap((rid) => {
						const link = view.linkType(rid);
						return link ? [[rid, []]] : [];
					}),
				),
				datasources: {},
				objectTypes: Object.fromEntries(
					Object.keys(request?.objectTypes ?? {}).flatMap((rid) => {
						const ot = view.objectType(rid);
						return ot ? [[rid, datasourcesOf(ot)]] : [];
					}),
				),
				manyToManyLinkTypes: {},
				linkTypeDatasources: Object.fromEntries(
					linkTypes.map((link) => [(link as { rid: string }).rid, []]),
				),
			});
		}

		if (rest === "/ontology/ontology/actionTypesForObjectTypes" || rest === "/ontology/ontology/connectedActionTypesForObjectTypes") {
			const request = await body();
			const requested = [
				...new Set([
					...Object.keys(request?.objectTypeVersions ?? {}),
					...Object.keys(request?.objectTypeBranches ?? {}),
					...(Array.isArray(request?.objectTypeRids)
						? request.objectTypeRids
						: []),
				]),
			];
			return json({
				actionTypes: Object.fromEntries(
					requested.map((rid) => {
						const objectType = view.objectType(rid);
						const actions = objectType
							? actionTypesOf(objectType.id)
							: [];
						return [rid, actions];
					}),
				),
				actionTypeRidsByObjectTypeRid: Object.fromEntries(
					requested.map((rid) => {
						const objectType = view.objectType(rid);
						const actions = objectType
							? actionTypesOf(objectType.id)
							: [];
						return [rid, actions.map((action) => action.metadata.rid)];
					}),
				),
			});
		}

		return undefined;
};

export default svc;
