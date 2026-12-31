import { distinctValues, findRecords } from "../lib/dataset-records";
import { isVirtual } from "../lib/dataset-rows";
import { objectTypeEdit } from "../lib/ontology-changes";
import {
	branchesOf,
	byRid,
	linkTypeDefs,
	schemaOf,
	txnsOf,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import {
	objectRidsOfDefinition,
	objectSetDefinitionOf,
} from "./object-set-service";
import { objectTypes } from "./phonograph2-objects";

const prefix = "/channel-service/api";
const objectRoutes = new Set([
	"/resolution/v1/objects",
	"/resolution/v2/objects",
]);
const objectSetRoutes = new Set([
	"/resolution/v1/object-set",
	"/resolution/v2/object-set-v2",
]);
const seriesRoutes = new Set([
	"/resolution/v1/root-objects-from-series",
	"/resolution/v2/root-objects-from-series",
	"/resolution/v3/root-objects-from-series",
]);
const numeric = new Set([
	"INTEGER",
	"LONG",
	"SHORT",
	"DOUBLE",
	"FLOAT",
	"DECIMAL",
]);
const objectPrefix = "ri.phonograph2-objects.main.object.";
const maxChannels = 1000;
const batchSize = 1000;

type Row = Record<string, string>;
type Source = ReturnType<typeof objectTypes>[number];

const branchRidOf = (datasetRid: string, name: string) =>
	`ri.branch-service.main.branch.${datasetRid.replaceAll(".", "-")}-${name}`;

const branchChain = (datasetRid: string, requested: string | null) => {
	const stored = branchesOf(datasetRid);
	const start = requested
		? stored.find(
				(branch) =>
					branch.id === requested ||
					branch.rid === requested ||
					branchRidOf(datasetRid, branch.id) === requested,
			)
		: undefined;
	const chain: string[] = [];
	for (
		let current = start;
		current && !chain.includes(current.id);
		current = stored.find((branch) => branch.id === current?.parentBranchId)
	)
		chain.push(current.id);
	if (!chain.includes("master")) chain.push("master");
	return chain;
};

const branchOf = (type: Source, branch: string | null) =>
	branchChain(type.datasetRid, branch).find((id) =>
		txnsOf(type.datasetRid).some(
			(txn) => txn.branchId === id && txn.status === "COMMITTED",
		),
	) ?? "master";

type Reader = ReturnType<typeof readerOf>;

const readerOf = (branch: string | null) => {
	const keyed = new Map<string, Promise<Row[]>>();
	const branchFor = (type: Source) =>
		isVirtual(type.datasetRid) ? undefined : branchOf(type, branch);
	const where = (type: Source, column: string, value: string) => {
		const key = JSON.stringify([type.id, column, value]);
		const cached = keyed.get(key);
		if (cached) return cached;
		const pending = findRecords(
			type.datasetRid,
			column,
			[value],
			undefined,
			branchFor(type),
		).catch(() => []);
		keyed.set(key, pending);
		return pending;
	};
	const preload = async (type: Source, column: string, values: string[]) => {
		const missing = [
			...new Set(
				values.filter(
					(value) => !keyed.has(JSON.stringify([type.id, column, value])),
				),
			),
		];
		for (let i = 0; i < missing.length; i += batchSize) {
			const chunk = missing.slice(i, i + batchSize);
			const rows = await findRecords(
				type.datasetRid,
				column,
				chunk,
				Number.MAX_SAFE_INTEGER,
				branchFor(type),
			).catch(() => []);
			const grouped = Map.groupBy(rows, (row) => row[column]);
			for (const value of chunk)
				keyed.set(
					JSON.stringify([type.id, column, value]),
					Promise.resolve(grouped.get(value) ?? []),
				);
		}
	};
	return {
		branch,
		preload,
		where,
		one: async (type: Source, column: string, value: string) =>
			(await where(type, column, value))[0],
		distinct: (type: Source, column: string, max: number) =>
			distinctValues(type.datasetRid, column, max, branchFor(type)).catch(
				() => [],
			),
	};
};

const linkKeys = (typeId: string) =>
	new Set(
		linkTypeDefs.flatMap((link) => [
			...(link.fromObjectType === typeId ? [link.fromKey] : []),
			...(link.toObjectType === typeId ? [link.toKey] : []),
		]),
	);

const channelFields = (type: Source, branch: string | null) => {
	const fields = (
		branchChain(type.datasetRid, branch)
			.map((id) => schemaOf(type.datasetRid, id))
			.find(Boolean) ?? { fields: type.fields }
	).fields;
	const keys = linkKeys(type.id);
	return fields.filter(
		(field) =>
			numeric.has(field.type.toUpperCase()) &&
			field.name !== type.primaryKey &&
			!keys.has(field.name),
	);
};

const typeOf = (id: string) =>
	objectTypes().find((type) => type.id === id || type.rid === id);

type SeriesConfig = {
	type: Source;
	parent: Source;
	seriesId: string;
	measure: string;
	root: string;
};

const classesOf = (raw: unknown): { kind?: string; name?: string }[] => {
	if (Array.isArray(raw)) return raw;
	if (typeof raw !== "string") return [];
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
};

const seriesConfigOf = (type: Source): SeriesConfig | undefined => {
	const roles: Record<string, string> = {};
	for (const [name, property] of Object.entries(
		objectTypeEdit(type.id)?.properties ?? {},
	))
		for (const typeClass of classesOf(property?.typeClasses)) {
			if (typeClass.kind !== "timeseries") continue;
			const role = String(typeClass.name).replace(/^timeseries_/, "");
			if (role === "sensor_type") roles.measure ??= name;
			else roles[role] ??= name;
		}
	if (!roles.measure || !roles.root_object_id) return undefined;
	const links = linkTypeDefs.filter(
		(link) =>
			link.toObjectType === type.id && link.toKey === roles.root_object_id,
	);
	const link =
		links.find((candidate) =>
			classesOf(candidate.metadata.oneTypeClasses).some(
				(typeClass) =>
					typeClass.kind === "hierarchy" && typeClass.name === "parent",
			),
		) ?? links[0];
	const parent = link ? typeOf(link.fromObjectType) : undefined;
	if (!link || !parent || link.fromKey !== parent.primaryKey) return undefined;
	return {
		type,
		parent,
		seriesId: roles.id ?? type.primaryKey,
		measure: roles.measure,
		root: roles.root_object_id,
	};
};

const seriesConfigs = () =>
	objectTypes().flatMap((type) => {
		const config = seriesConfigOf(type);
		return config ? [config] : [];
	});

const seriesRowsFor = async (
	config: SeriesConfig,
	rootPk: string,
	reader: Reader,
) => {
	const rows = await reader.where(config.type, config.root, rootPk);
	const byMeasure = new Map<string, Row>();
	for (const row of rows) {
		const measure = row[config.measure];
		if (!measure || byMeasure.has(measure)) continue;
		byMeasure.set(measure, row);
	}
	return byMeasure;
};

const seriesChannelIds = async (rootId: string, reader: Reader) => [
	...new Set(
		(
			await Promise.all(
				seriesConfigs()
					.filter((config) => config.parent.id === rootId)
					.map((config) =>
						reader.distinct(config.type, config.measure, maxChannels + 1),
					),
			)
		).flat(),
	),
];

const plain = (value: unknown): string | undefined => {
	if (value === null || value === undefined) return undefined;
	if (typeof value !== "object") return String(value);
	const tagged = value as Record<string, unknown>;
	const inner = tagged[String(tagged.type)];
	if (inner === undefined || inner === null) return undefined;
	if (typeof inner === "object") {
		const wrapped = (inner as Record<string, unknown>).value;
		return wrapped === undefined ? undefined : String(wrapped);
	}
	return String(inner);
};

const primaryKeyOf = (primaryKey: unknown) => {
	if (!primaryKey || typeof primaryKey !== "object") return undefined;
	return plain(Object.values(primaryKey)[0]);
};

const parseObjectId = (id: string) => {
	if (!id.startsWith(objectPrefix)) return undefined;
	const rest = id.slice(objectPrefix.length);
	const type = objectTypes().find((candidate) =>
		rest.startsWith(`${candidate.id}.`),
	);
	if (!type) return undefined;
	try {
		return { type, pk: decodeURIComponent(rest.slice(type.id.length + 1)) };
	} catch {
		return undefined;
	}
};

const numberOf = (raw: string | undefined) => {
	if (raw === undefined || raw.trim() === "") return undefined;
	const value = Number(raw);
	return Number.isFinite(value) ? value : undefined;
};

const constants = (type: Source, row: Row, branch: string | null) =>
	channelFields(type, branch).flatMap((field) => {
		const value = numberOf(row[field.name]);
		return value === undefined ? [] : [{ channelId: field.name, value }];
	});

const typedKey = (type: Source, pk: string) => {
	const field = type.fields.find((candidate) => candidate.name === type.primaryKey);
	const kind = field?.type.toUpperCase();
	const value =
		kind === "INTEGER" || kind === "SHORT"
			? { type: "integer", integer: Number(pk) }
			: kind === "DOUBLE" || kind === "FLOAT"
				? { type: "double", double: Number(pk) }
				: kind === "LONG"
					? { type: "long", long: pk }
					: { type: "string", string: pk };
	return {
		[`ri.ontology.main.property.${type.id}.${type.primaryKey}`]: value,
	};
};

const resolveObject = async (
	id: string,
	channelIds: string[],
	reader: Reader,
) => {
	const parsed = parseObjectId(id);
	if (!parsed) return undefined;
	const row = await reader.one(parsed.type, parsed.type.primaryKey, parsed.pk);
	if (!row) return undefined;
	const available = new Map(
		constants(parsed.type, row, reader.branch).map((entry) => [
			entry.channelId,
			entry,
		]),
	);
	const series = seriesConfigs().filter(
		(config) => config.parent.id === parsed.type.id,
	);
	const resolved: Record<string, unknown> = {};
	for (const channelId of channelIds) {
		const entry = available.get(channelId);
		if (entry) {
			resolved[channelId] = {
				type: "constantNumericChannelResolution",
				constantNumericChannelResolution: { value: entry.value },
			};
			continue;
		}
		for (const config of series) {
			const seriesRow = (await seriesRowsFor(config, parsed.pk, reader)).get(
				channelId,
			);
			if (!seriesRow) continue;
			const seriesPk = seriesRow[config.type.primaryKey];
			resolved[channelId] = {
				type: "seriesChannelResolutionV2",
				seriesChannelResolutionV2: {
					resolutionInformation: {
						type: "legacySeriesChannelResolution",
						legacySeriesChannelResolution: {
							seriesObjectTypeId: config.type.id,
							seriesId: seriesRow[config.seriesId] || seriesPk,
							isEnum: false,
							seriesObjectRid: `${objectPrefix}${config.type.id}.${encodeURIComponent(seriesPk)}`,
						},
					},
				},
			};
			break;
		}
	}
	return resolved;
};

const resolveAll = async (
	ids: string[],
	channelIds: string[],
	branch: string | null,
) => {
	const reader = readerOf(branch);
	const parsedIds = ids.flatMap((id) => parseObjectId(id) ?? []);
	for (const items of Map.groupBy(parsedIds, (item) => item.type.id).values())
		await reader.preload(
			items[0].type,
			items[0].type.primaryKey,
			items.map((item) => item.pk),
		);
	const resolutions: Record<string, unknown> = {};
	for (const id of ids) {
		const resolved = await resolveObject(id, channelIds, reader);
		if (resolved) resolutions[id] = resolved;
	}
	return { resolutions };
};

const rootsOfSeries = async (locator: any, reader: Reader) => {
	const config = seriesConfigs().find(
		(candidate) =>
			candidate.type.id === locator?.objectTypeRid ||
			candidate.type.rid === locator?.objectTypeRid,
	);
	const pk = primaryKeyOf(locator?.objectPrimaryKey);
	if (!config || pk === undefined) return [];
	const row = await reader.one(config.type, config.type.primaryKey, pk);
	const rootPk = row?.[config.root];
	const channel = row?.[config.measure];
	if (!row || !rootPk || !channel) return [];
	return [
		{
			channel,
			rootObjectId: {
				objectTypeRid: config.parent.rid,
				objectPrimaryKey: typedKey(config.parent, rootPk),
			},
		},
	];
};

const invalid = (name: string) =>
	json(
		{ errorCode: "INVALID_ARGUMENT", errorName: `${name}:InvalidRequest` },
		{ status: 400 },
	);

const strings = (value: unknown) =>
	Array.isArray(value)
		? value.filter((entry): entry is string => typeof entry === "string")
		: undefined;

const objectSetIds = async (body: Record<string, any>) => {
	const reference =
		body.objectSetRid ??
		body.objectSet?.objectSetRid ??
		body.objectSet?.reference?.objectSetRid ??
		(typeof body.objectSet?.reference === "string"
			? body.objectSet.reference
			: undefined);
	const definition = reference
		? objectSetDefinitionOf(reference)
		: body.objectSet;
	if (!definition) return [];
	try {
		return await objectRidsOfDefinition(definition);
	} catch {
		return [];
	}
};

export const aiFdeChannelResolution = {
	name: "ai-fde-channel-resolution",
	prefix: "/ai-fde/api/resolution/v1/root-objects-from-series",
	handle: (ctx: Ctx) => {
		if (ctx.path !== "/ai-fde/api/resolution/v1/root-objects-from-series") return undefined;
		const path = `${prefix}/resolution/v1/root-objects-from-series`;
		return service.handle({ ...ctx, path, url: new URL(`${ctx.url.origin}${path}${ctx.url.search}`) });
	},
} satisfies Service;

const service = {
	name: "channel-service",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const metadata = path.startsWith("/metadata/");
		const owner = ctx.url.searchParams.get("owningRid");
		const branch = ctx.url.searchParams.get("branch");
		if (owner && !byRid(owner)) {
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: `${metadata ? "ChannelMetadataService" : "ChannelResolutionService"}:ResourceNotFound`,
				},
				{ status: 404 },
			);
		}
		const reader = readerOf(branch);
		if (ctx.method === "GET" && path === "/metadata/v1/channels") {
			const entries = await Promise.all(
				ctx.url.searchParams.getAll("rootObjectTypeIds").map(async (id) => {
					const type = typeOf(id);
					const all = type
						? [
								...channelFields(type, branch).map((field) => ({
									type: "constant",
									constant: { channelId: field.name, dataType: "double" },
								})),
								...(await seriesChannelIds(type.id, reader)).map(
									(channelId) => ({
										type: "series",
										series: { channelId, isEnum: false },
									}),
								),
							]
						: [];
					return [
						id,
						{
							channels: all.slice(0, maxChannels),
							isTruncated: all.length > maxChannels,
						},
					] as const;
				}),
			);
			return json({ channelsByRootObjectType: Object.fromEntries(entries) });
		}
		if (ctx.method === "GET" && path === "/metadata/v1/root-objects") {
			const roots = await Promise.all(
				objectTypes().map(async (type) =>
					channelFields(type, branch).length > 0 ||
					(await seriesChannelIds(type.id, reader)).length > 0
						? [type.id]
						: [],
				),
			);
			return json({ rootObjectTypeIds: roots.flat() });
		}
		if (ctx.method === "POST" && path === "/metadata/v1/channels") {
			const body = await ctx.body();
			if (!Array.isArray(body?.rootObjects))
				return invalid("ChannelMetadataService");
			const objectChannelMetadata = [];
			for (const rootObject of body.rootObjects) {
				const type = typeOf(String(rootObject?.objectTypeRid ?? ""));
				const pk = primaryKeyOf(rootObject?.objectPrimaryKey);
				const row =
					type && pk !== undefined
						? await reader.one(type, type.primaryKey, pk)
						: undefined;
				const series =
					type && row
						? await Promise.all(
								seriesConfigs()
									.filter((config) => config.parent.id === type.id)
									.map(async (config) => [
										...(
											await seriesRowsFor(config, row[type.primaryKey], reader)
										).keys(),
									]),
							)
						: [];
				const channels =
					type && row
						? [
								...constants(type, row, branch).map((entry) => entry.channelId),
								...series.flat(),
							]
						: [];
				objectChannelMetadata.push({
						rootObject,
						channels: [...new Set(channels)].map((channelId) => ({
							channelId,
							isEnum: false,
						})),
					failures: [],
				});
			}
			return json({ objectChannelMetadata });
		}
		if (ctx.method === "POST" && objectRoutes.has(path)) {
			const body = await ctx.body();
			const ids = strings(body?.rootObjectIds);
			const channelIds = strings(body?.channelIds);
			if (!ids || !channelIds) return invalid("ChannelResolutionService");
			return json(await resolveAll(ids, channelIds, branch));
		}
		if (ctx.method === "POST" && objectSetRoutes.has(path)) {
			const body = await ctx.body();
			const channelIds = strings(body?.channelIds);
			if (!channelIds) return invalid("ChannelResolutionService");
			return json(
				await resolveAll(await objectSetIds(body), channelIds, branch),
			);
		}
		if (ctx.method === "POST" && seriesRoutes.has(path)) {
			const body = await ctx.body();
			if (path === "/resolution/v3/root-objects-from-series") {
				if (!Array.isArray(body?.seriesObjects))
					return invalid("ChannelResolutionServiceV3");
				return json({
					seriesToRootObjects: await Promise.all(
						body.seriesObjects.map(async (seriesObjectLocator: unknown) => ({
							seriesObjectLocator,
							rootObjectResolutions: {
								type: "rootObjectResolution",
								rootObjectResolution: await rootsOfSeries(
									seriesObjectLocator,
									reader,
								),
							},
						})),
					),
				});
			}
			const map = body?.seriesObjectsMap;
			const entries =
				map && typeof map === "object" && !Array.isArray(map)
					? Object.entries(map)
					: [];
			return json({
				seriesToRootObjects: Object.fromEntries(
					await Promise.all(
						entries.map(
							async ([name, locator]) =>
								[name, await rootsOfSeries(locator, reader)] as const,
						),
					),
				),
			});
		}
		return undefined;
	},
} satisfies Service;

export default service;
