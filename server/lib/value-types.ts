import { kvGet, kvWriter } from "../db";
import {
	byRid,
	objectTypeDefs,
	resources,
	schemaOf,
	type Resource,
} from "./store";

type Json = Record<string, any>;

export type ValueTypeVersion = {
	id: string;
	semanticVersion: string;
	baseType: Json;
	constraints: Json[];
	exampleValues: Json[];
	createdAt: string;
};

export type StoredValueType = {
	rid: string;
	apiName: string;
	displayMetadata: { displayName: string; description: string };
	status: Json;
	permissioningRid: Json;
	versions: ValueTypeVersion[];
	createdAt: string;
};

type State = { valueTypes: Record<string, StoredValueType> };

const stored = await kvGet<State>("fossantir", "value-types");
const valueTypes = new Map(Object.entries(stored?.valueTypes ?? {}));
const persist = kvWriter("fossantir", "value-types", () => ({
	valueTypes: Object.fromEntries(valueTypes),
}));

export const valueTypeRidPrefix = "ri.type-registry.main.value-type.";
export const homeNamespaceRid = "ri.compass.main.folder.home";

const cid = (s: string) => Buffer.from(`fossantir:${s}`).toString("base64");

export class ValueTypeError extends Error {
	constructor(
		readonly status: number,
		readonly errorCode: string,
		readonly errorName: string,
		readonly parameters: Json = {},
	) {
		super(errorName);
	}
}

const notFound = (rid: string) =>
	new ValueTypeError(404, "NOT_FOUND", "TypeRegistry:ValueTypeNotFound", {
		valueTypeRid: rid,
	});

const invalid = (reason: string) =>
	new ValueTypeError(400, "INVALID_ARGUMENT", "TypeRegistry:InvalidValueType", {
		reason,
	});

const apiNamePattern = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const identifiersUnique = (baseType: Json): boolean => {
	if (baseType.type === "structV2") {
		const fields: Json[] = baseType.structV2?.fields ?? [];
		const names = fields.map((field) => String(field.identifier ?? ""));
		if (!names.length || names.some((name) => !name)) return false;
		if (new Set(names).size !== names.length) return false;
		return fields.every((field) => baseTypeValid(field.baseType));
	}
	if (baseType.type === "array") return baseTypeValid(baseType.array?.elementType);
	if (baseType.type === "optional")
		return baseTypeValid(baseType.optional?.wrappedType);
	return true;
};

const baseTypeValid = (baseType: unknown): boolean =>
	typeof baseType === "object" &&
	baseType !== null &&
	typeof (baseType as Json).type === "string" &&
	identifiersUnique(baseType as Json);

const now = () => new Date().toISOString();

const nextSemanticVersion = (versions: ValueTypeVersion[]) =>
	`0.${versions.length + 1}.0`;

const makeVersion = (
	versions: ValueTypeVersion[],
	request: Json,
): ValueTypeVersion => {
	if (!baseTypeValid(request.baseType)) throw invalid("invalid base type");
	return {
		id: crypto.randomUUID(),
		semanticVersion: nextSemanticVersion(versions),
		baseType: request.baseType,
		constraints: Array.isArray(request.constraints) ? request.constraints : [],
		exampleValues: Array.isArray(request.exampleValues)
			? request.exampleValues
			: [],
		createdAt: now(),
	};
};

export const namespaceOf = (valueType: StoredValueType): string =>
	valueType.permissioningRid?.compassNamespace ?? homeNamespaceRid;

export const requestedNamespace = (request: Json): string =>
	request?.permissioningRid?.compassNamespace ?? homeNamespaceRid;

const objectTypeRid = (id: string) => `ri.ontology.main.object-type.${id}`;

const resourceMetadata = (resource: Resource) => ({
	__typename: "ResourceMetadata",
	rid: resource.rid,
	name: resource.name,
	alias: resource.name,
	openUrl: `/workspace/compass/view/${encodeURIComponent(resource.rid)}`,
	type: { iconName: "database" },
	statusInfo: null,
	trashedStatus: "NOT_TRASHED",
	_id: cid(`ResourceMetadata:${resource.rid}`),
});

const objectTypeMetadata = (id: string) => ({
	__typename: "ResourceMetadata",
	rid: objectTypeRid(id),
	name: id,
	alias: id,
	openUrl: `/workspace/ontology-manager/object-type/${encodeURIComponent(
		objectTypeRid(id),
	)}`,
	type: { iconName: "ontology" },
	statusInfo: null,
	trashedStatus: "NOT_TRASHED",
	_id: cid(`ResourceMetadata:${objectTypeRid(id)}`),
});

const dependentsOf = (rid: string) => {
	const dependentRids = new Set<string>();
	const values: Json[] = [];
	const add = (item: Json) => {
		if (dependentRids.has(item.rid)) return;
		dependentRids.add(item.rid);
		values.push(item);
	};
	for (const def of objectTypeDefs) {
		if (def.properties.some((field) => field.valueTypeRid === rid)) {
			add(objectTypeMetadata(def.id));
			continue;
		}
		const resource = byRid(def.datasetRid);
		const fields = schemaOf(def.datasetRid)?.fields ?? [];
		if (
			resource?.type === "dataset" &&
			fields.some((field) => field.valueTypeRid === rid)
		)
			add(objectTypeMetadata(def.id));
	}
	for (const resource of resources) {
		if (resource.type !== "dataset") continue;
		const fields = schemaOf(resource.rid)?.fields ?? [];
		if (fields.some((field) => field.valueTypeRid === rid))
			add(resourceMetadata(resource));
	}
	return {
		__typename: "ValueTypeVersionDependentsPage",
		values,
	};
};

const prepareValueType = (request: Json, existingTypes: Iterable<StoredValueType>) => {
	if (!request || typeof request !== "object") throw invalid("invalid value type");
	const displayName = String(request.displayMetadata?.displayName ?? "").trim();
	const apiName = String(request.apiName ?? "").trim();
	if (!displayName) throw invalid("display name is required");
	if (!apiNamePattern.test(apiName)) throw invalid("invalid api name");
	const permissioningRid = request.permissioningRid ?? {
		type: "compassNamespace",
		compassNamespace: homeNamespaceRid,
	};
	if (
		Array.from(existingTypes).some(
			(existing) =>
				existing.apiName === apiName &&
				namespaceOf(existing) === (permissioningRid.compassNamespace ?? homeNamespaceRid),
		)
	)
		throw new ValueTypeError(
			409,
			"CONFLICT",
			"TypeRegistry:ValueTypeApiNameConflict",
			{ apiName },
		);
	const version = makeVersion([], request);
	const valueType: StoredValueType = {
		rid: `${valueTypeRidPrefix}${crypto.randomUUID()}`,
		apiName,
		displayMetadata: {
			displayName,
			description: String(request.displayMetadata?.description ?? ""),
		},
		status: request.status ?? { type: "active", active: {} },
		permissioningRid,
		versions: [version],
		createdAt: now(),
	};
	return valueType;
};

const createdRef = (valueType: StoredValueType) => ({
	rid: valueType.rid,
	versionId: valueType.versions[0].id,
});

export const createValueType = (request: Json) => {
	const valueType = prepareValueType(request, valueTypes.values());
	valueTypes.set(valueType.rid, valueType);
	persist();
	return createdRef(valueType);
};

export const batchCreateValueTypes = async (request: Json) => {
	if (!Array.isArray(request?.valueTypes)) throw invalid("valueTypes must be an array");
	const existing = Array.from(valueTypes.values());
	const created = request.valueTypes.map((item: Json) => {
		const valueType = prepareValueType(item, existing);
		existing.push(valueType);
		return valueType;
	});
	for (const valueType of created) valueTypes.set(valueType.rid, valueType);
	if (created.length) await persist();
	return { valueTypes: created.map(createdRef) };
};

export const findValueType = (rid: string) => valueTypes.get(rid);

const require_ = (rid: string) => {
	const valueType = findValueType(rid);
	if (!valueType) throw notFound(rid);
	return valueType;
};

export const updateValueType = (rid: string, request: Json) => {
	const valueType = require_(rid);
	const displayName = String(request.displayMetadata?.displayName ?? "").trim();
	if (request.displayMetadata && !displayName) throw invalid("display name is required");
	if (request.apiName !== undefined) {
		const apiName = String(request.apiName).trim();
		if (!apiNamePattern.test(apiName)) throw invalid("invalid api name");
		if (
			Array.from(valueTypes.values()).some(
				(existing) =>
					existing.rid !== rid &&
					existing.apiName === apiName &&
					namespaceOf(existing) === namespaceOf(valueType),
			)
		)
			throw new ValueTypeError(
				409,
				"CONFLICT",
				"TypeRegistry:ValueTypeApiNameConflict",
				{ apiName },
			);
		valueType.apiName = apiName;
	}
	if (request.displayMetadata) {
		valueType.displayMetadata = {
			displayName,
			description: String(request.displayMetadata.description ?? ""),
		};
	}
	if (request.status) valueType.status = request.status;
	persist();
};

export const createVersion = async (rid: string, request: Json) => {
	const valueType = require_(rid);
	const version = makeVersion(valueType.versions, request);
	valueType.versions.push(version);
	await persist();
	return { rid, versionId: version.id, semanticVersion: version.semanticVersion };
};

export const deleteValueType = async (rid: string) => {
	require_(rid);
	valueTypes.delete(rid);
	await persist();
};

const versionOf = (valueType: StoredValueType, versionId?: string | null) => {
	const latest = valueType.versions[valueType.versions.length - 1];
	if (!versionId) return latest;
	const found = valueType.versions.find((version) => version.id === versionId);
	if (!found) throw notFound(valueType.rid);
	return found;
};

const metadataOf = (valueType: StoredValueType, version: ValueTypeVersion) => ({
	rid: valueType.rid,
	apiName: valueType.apiName,
	displayMetadata: valueType.displayMetadata,
	status: valueType.status,
	baseType: version.baseType,
	permissioningRid: valueType.permissioningRid,
	versionId: version.id,
	semanticVersion: version.semanticVersion,
});

export const getValueType = (rid: string, versionId?: string | null) => {
	const valueType = require_(rid);
	const version = versionOf(valueType, versionId);
	return {
		valueType: {
			rid,
			baseType: version.baseType,
			constraints: version.constraints,
			exampleValues: version.exampleValues,
		},
		metadata: metadataOf(valueType, version),
	};
};

export const valueTypeNamespaces = () => [
	...new Set(Array.from(valueTypes.values()).map(namespaceOf)),
];

type Readable = (namespace: string) => boolean;

export const batchGetValueTypes = (request: Json, canRead: Readable = () => true) => ({
	valueTypes: (Array.isArray(request.valueTypes) ? request.valueTypes : [])
		.filter((item: Json) => {
			const found = findValueType(String(item?.rid));
			return found && canRead(namespaceOf(found));
		})
		.map((item: Json) => getValueType(String(item.rid), item.versionId)),
});

const page = <T>(items: T[], pageSize: unknown, pageToken: unknown) => {
	const offset = Math.max(0, Number(pageToken) || 0);
	const size = Math.min(1000, Math.max(1, Number(pageSize) || 100));
	return {
		values: items.slice(offset, offset + size),
		nextPageToken:
			offset + size < items.length ? String(offset + size) : null,
	};
};

export const getValueTypeVersions = (rid: string, request: Json) => {
	const valueType = require_(rid);
	const paged = page(
		[...valueType.versions].reverse(),
		request.pageSize,
		request.pageToken,
	);
	return {
		versions: paged.values.map((version) => ({
			versionId: version.id,
			semanticVersion: version.semanticVersion,
			createdAt: version.createdAt,
		})),
		nextPageToken: paged.nextPageToken,
	};
};

const scopeRidOf = (request: Json): string | undefined =>
	request.permissioningRid?.compassNamespace ??
	request.compassNamespace ??
	request.namespaceRid;

export const getValueTypesInScope = (request: Json, canRead: Readable = () => true) => {
	const scope = scopeRidOf(request);
	const matching = Array.from(valueTypes.values()).filter(
		(valueType) =>
			canRead(namespaceOf(valueType)) && (!scope || namespaceOf(valueType) === scope),
	);
	const paged = page(matching, request.pageSize, request.pageToken);
	return {
		valueTypes: paged.values.map((valueType) =>
			getValueType(valueType.rid),
		),
		nextPageToken: paged.nextPageToken,
	};
};

const baseTypeEnum = (baseType: Json) =>
	baseType.type === "structV2" ? "STRUCT" : String(baseType.type).toUpperCase();

const nameMatches = (valueType: StoredValueType, text: string) => {
	const needle = text.toLowerCase();
	return (
		valueType.displayMetadata.displayName.toLowerCase().includes(needle) ||
		valueType.apiName.toLowerCase().includes(needle)
	);
};

const matchesClause = (valueType: StoredValueType, clause: Json): boolean => {
	const nested: Json[] = Array.isArray(clause.clauses) ? clause.clauses : [];
	if (nested.length) {
		const results = nested.map((item) => matchesClause(valueType, item));
		if (clause.type === "OR") return results.some(Boolean);
		return results.every(Boolean);
	}
	const latest = versionOf(valueType);
	if (clause.rid && clause.rid !== valueType.rid) return false;
	if (
		clause.permissioningRid &&
		clause.permissioningRid !== namespaceOf(valueType)
	)
		return false;
	if (clause.baseType && clause.baseType !== baseTypeEnum(latest.baseType))
		return false;
	if (clause.nameIncludes && !nameMatches(valueType, String(clause.nameIncludes)))
		return false;
	return true;
};

export const listValueTypes = (args: Json) => {
	const filter: Json = args.filter ?? args.valueTypeFilter ?? {};
	const sort: Json = args.sort ?? args.valueTypeSort ?? {};
	const direction = sort.direction === "DESCENDING" ? -1 : 1;
	const matches = Array.from(valueTypes.values())
		.filter((valueType) => matchesClause(valueType, filter))
		.sort(
			(a, b) =>
				a.displayMetadata.displayName.localeCompare(
					b.displayMetadata.displayName,
				) * direction,
		);
	const paged = page(matches, args.pageSize ?? 50, args.pageToken);
	return {
		totalNumberOfResults: matches.length,
		nextPageToken: paged.nextPageToken,
		values: paged.values.map(graphqlValueType),
	};
};

const gqlBaseType = (baseType: Json): Json => {
	const kind =
		baseType.type === "structV2" ? "Struct" : capitalize(String(baseType.type));
	return { __typename: `ValueTypeBaseType_${kind}`, _id: cid(`BaseType:${kind}`) };
};

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const gqlValue = (value: Json): Json => {
	const kind = capitalize(String(value?.type));
	const payload = value?.[value?.type];
	if (value?.type === "array")
		return {
			__typename: "ValueTypeValue_Array",
			arrayValue: (payload as Json[]).map(gqlValue),
		};
	if (value?.type === "optional")
		return {
			__typename: "ValueTypeValue_Optional",
			optionalValue: payload == null ? null : gqlValue(payload),
		};
	return { __typename: `ValueTypeValue_${kind}`, value: payload };
};

const exampleOf = (value: Json): Json => {
	const inner = value?.value ?? value;
	return gqlValue(inner);
};

const gqlVersion = (valueType: StoredValueType, version: ValueTypeVersion) => ({
	__typename: "ValueTypeVersion",
	id: version.id,
	semanticVersion: version.semanticVersion,
	baseType: gqlBaseType(version.baseType),
	exampleValues: version.exampleValues.map(exampleOf),
	created: { __typename: "Timestamp", time: version.createdAt },
	dependents: dependentsOf(valueType.rid),
	_id: cid(`ValueTypeVersion:${valueType.rid}:${version.id}`),
});

export const graphqlValueType = (valueType: StoredValueType) => ({
	__typename: "ValueType",
	rid: valueType.rid,
	displayName: valueType.displayMetadata.displayName,
	description: valueType.displayMetadata.description,
	namespace: { __typename: "Namespace", rid: namespaceOf(valueType) },
	latestVersion: gqlVersion(valueType, versionOf(valueType)),
	_id: cid(`ValueType:${valueType.rid}`),
});

export const valueTypeChild = (
	parent: Json,
	field: string,
	args: Json,
): unknown => {
	const valueType = findValueType(String(parent.rid));
	if (!valueType) return undefined;
	if (field === "version") {
		const found = valueType.versions.find(
			(version) => version.id === args.versionId,
		);
		return found ? gqlVersion(valueType, found) : null;
	}
	if (field === "versions") {
		const paged = page(
			[...valueType.versions].reverse(),
			args.pageSize,
			args.pageToken,
		);
		return {
			__typename: "ValueTypeVersionsPage",
			values: paged.values.map((version) => gqlVersion(valueType, version)),
			nextPageToken: paged.nextPageToken,
		};
	}
	return undefined;
};

export const valueTypeResolvers = {
	valueTypes: (args: Json) => listValueTypes(args),
	valueType: (args: Json) => {
		const valueType = findValueType(String(args.rid));
		return valueType ? graphqlValueType(valueType) : null;
	},
};

export const clearValueTypes = () => {
	valueTypes.clear();
	persist();
};
