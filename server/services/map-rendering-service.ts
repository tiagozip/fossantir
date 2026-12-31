import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { customInterfaceTypes } from "../lib/ontology-changes";
import { byRid, me } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { executeRender, seedRenderers } from "./map-tiles";
import { getFunctionRecord, getFunctionSpec } from "./function-registry";
import { allObjectTypes } from "./ontology-metadata";
import { managedSymbolTypes, symbolFile, symbolType as managedSymbolType } from "./map-symbol-management";
import { symbolSdf } from "../lib/symbol-sdf";

type Ref = {
	type?: string;
	literal?: Definition;
	stored?: string | { rid?: string };
	defaults?: { inputType?: unknown };
};

type Definition = {
	inputType?: unknown;
	inherit?: Ref[];
	items?: Record<string, unknown>;
	itemPatches?: Record<string, unknown>;
	itemRemovals?: string[];
};

type Resolution = {
	items: Record<string, unknown>;
	errors: Record<string, { type: string; message?: string }>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);

const merge = (base: unknown, patch: unknown): unknown => {
	if (!isRecord(base) || !isRecord(patch)) return structuredClone(patch);
	const out: Record<string, unknown> = { ...structuredClone(base) };
	for (const [key, value] of Object.entries(patch))
		out[key] = key in out ? merge(out[key], value) : structuredClone(value);
	return out;
};

const storedRid = (ref: Ref) =>
	typeof ref.stored === "string" ? ref.stored : ref.stored?.rid;

const validRef = (ref: unknown): boolean => {
	if (!isRecord(ref)) return false;
	if (ref.type === "literal") return validDefinition(ref.literal);
	if (ref.type === "stored") return !!storedRid(ref as Ref);
	if (ref.type === "defaults") return ref.defaults?.inputType != null;
	return false;
};

const validDefinition = (definition: unknown): boolean => {
	if (!isRecord(definition)) return false;
	if (definition.inherit !== undefined) {
		if (!Array.isArray(definition.inherit)) return false;
		if (!definition.inherit.every(validRef)) return false;
	}
	for (const key of ["items", "itemPatches"])
		if (definition[key] !== undefined && !isRecord(definition[key]))
			return false;
	return (
		definition.itemRemovals === undefined ||
		(Array.isArray(definition.itemRemovals) &&
			definition.itemRemovals.every((key: unknown) => typeof key === "string"))
	);
};

const emptyDefaults = (inputType: unknown): Definition => ({
	inputType,
	items: {},
	inherit: [],
	itemPatches: {},
	itemRemovals: [],
});

const prefix = "/map-rendering-service/api";
const defaultsKey = (inputType: unknown) => JSON.stringify(inputType);

const definitionOf = (ref: Ref | undefined): Definition | undefined => {
	if (ref?.type === "literal") return ref.literal;
	if (ref?.type === "defaults")
		return (
			defaults.get(defaultsKey(ref.defaults?.inputType)) ??
			emptyDefaults(ref.defaults?.inputType)
		);
	if (ref?.type === "stored") return stored.get(storedRid(ref) ?? "");
	return undefined;
};

const refKey = (ref: Ref) =>
	ref.type === "stored"
		? `stored:${storedRid(ref)}`
		: ref.type === "defaults"
			? `defaults:${defaultsKey(ref.defaults?.inputType)}`
			: undefined;

const resolve = (definition: Definition, trail: string[]): Resolution => {
	const errors: Resolution["errors"] = {};
	let items: Record<string, unknown> = {};
	for (const [index, ref] of (definition.inherit ?? []).entries()) {
		const slot = `inherit.${index}`;
		const key = refKey(ref);
		if (key && trail.includes(key)) {
			errors[slot] = {
				type: "circularInheritance",
				message: [...trail, key].join(" -> "),
			};
			continue;
		}
		const parent = definitionOf(ref);
		if (!parent) {
			errors[slot] = {
				type: "rendererSetNotFound",
				message: key ?? "unsupported reference",
			};
			continue;
		}
		const inherited = resolve(parent, key ? [...trail, key] : trail);
		items = { ...items, ...inherited.items };
		for (const [errorKey, error] of Object.entries(inherited.errors))
			errors[`${slot}.${errorKey}`] = error;
	}
	for (const [key, item] of Object.entries(definition.items ?? {}))
		items[key] = structuredClone(item);
	for (const [key, patch] of Object.entries(definition.itemPatches ?? {})) {
		if (!(key in items)) {
			errors[key] = { type: "patchTargetNotFound", message: key };
			continue;
		}
		items[key] = merge(items[key], patch);
	}
	for (const key of definition.itemRemovals ?? []) delete items[key];
	return { items, errors };
};

const loadedSet = (definition: Definition, ref?: Ref) => {
	const root = ref ? refKey(ref) : undefined;
	const { items, errors } = resolve(definition, root ? [root] : []);
	return {
		definition,
		resolved: {
			inputType: definition.inputType,
			items: Object.fromEntries(
				Object.entries(items).map(([key, value]) => [
					key,
					{ state: { type: "success", success: { definition: value } } },
				]),
			),
			errors,
		},
	};
};

const propertyKinds: Record<string, string[]> = {
	string: ["string"],
	boolean: ["boolean"],
	integerNumber: ["integer", "long"],
	fractionalNumber: ["integer", "long", "double", "float"],
	geoShape: ["geoshape", "geohash"],
};

type OntologyObject = ReturnType<typeof allObjectTypes>[number];
const objectOf = (rid: unknown): OntologyObject | undefined =>
	allObjectTypes().find((object) => object.rid === rid);

const defaultSymbolColor = "#4C90F0";
const safeColor = (value: unknown) =>
	typeof value === "string" && /^#[0-9a-fA-F]{3,8}$/.test(value)
		? value
		: defaultSymbolColor;
const symbolPrefix = "object-type.";
const symbolObject = (id: string) =>
	id.startsWith(symbolPrefix)
		? allObjectTypes().find(
				(object) => object.apiName === id.slice(symbolPrefix.length),
			)
		: undefined;
const objectTypeOfObject = (rid: unknown) => {
	if (typeof rid !== "string") return;
	const objectPrefix = "ri.phonograph2-objects.main.object.";
	if (!rid.startsWith(objectPrefix)) return;
	const rest = rid.slice(objectPrefix.length);
	return allObjectTypes()
		.filter((object) => rest.startsWith(`${object.apiName}.`))
		.sort((a, b) => b.apiName.length - a.apiName.length)[0];
};

const compatibility = (object: OntologyObject) => {
	const kinds = Object.values(object.propertyTypes).map(
		(property) => property.type.type,
	);
	if (kinds.includes("geohash") || kinds.includes("geoshape"))
		return "WITHOUT_CONFIG";
	const names = Object.values(object.propertyTypes).map((property) =>
		property.apiName.toLowerCase(),
	);
	const hasLat = names.some((name) => name === "lat" || name === "latitude");
	const hasLon = names.some((name) =>
		["lon", "lng", "longitude"].includes(name),
	);
	return hasLat && hasLon ? "ACTION_NEEDED" : "NEVER";
};

const compatibleInputs = (
	object: OntologyObject | undefined,
	parameterType: unknown,
) => {
	const kinds = propertyKinds[(parameterType as { type?: string })?.type ?? ""];
	if (!object || !kinds) return { inputs: [] };
	return {
		inputs: Object.values(object.propertyTypes)
			.filter((property) => kinds.includes(property.type.type))
			.map((property) => ({
				expression: {
					type: "propertyValue",
					propertyValue: {
						property: { type: "property", property: property.rid },
					},
				},
			})),
	};
};
const { map: stored, save: saveStored } = await persistentMap<string, Definition>(
	"map-rendering-service",
	"renderer-sets",
);
const { map: defaults, save: saveDefaults } = await persistentMap<
	string,
	Definition
>("map-rendering-service", "renderer-defaults");
const notFound = (service: string, thing: string) =>
	json(
		{ errorCode: "NOT_FOUND", errorName: `${service}:${thing}NotFound` },
		{ status: 404 },
	);
const page = { values: [], nextPageToken: null };
const symbolType = (object: OntologyObject) => ({
	id: `object-type.${object.apiName}`,
	rid: `object-type.${object.apiName}`,
	version: "1.0.0",
	displayName: object.displayMetadata.displayName,
	definition: {
		type: "generic",
		generic: {
			icon: object.displayMetadata.icon.blueprint.name,
			color: object.displayMetadata.icon.blueprint.color,
			objectTypeRid: object.rid,
		},
	},
});
const managedView = (item: ReturnType<typeof managedSymbolTypes>[number], version?: string) => {
	const found = version ? item.versions.find((entry) => entry.version === version) : item.versions.at(-1);
	return { id: item.id, rid: item.id, version: found?.version ?? null, displayName: item.metadata.displayName, definition: found?.logic ?? null };
};
const loadSymbolType = (ref: unknown) => {
	const { id, rid, version } = (typeof ref === "string" ? { id: ref } : ref ?? {}) as { id?: string; rid?: string; version?: string };
	const key = id ?? rid;
	if (!key) return undefined;
	const seeded = allSymbolTypes().find((item) => item.id === key);
	if (seeded) return seeded;
	const managed = managedSymbolType(key);
	const view = managed && managedView(managed, version);
	return view?.definition ? view : undefined;
};
const allSymbolTypes = () => allObjectTypes().map(symbolType);



const service = {
	name: "map-rendering-service",
	prefix,
	async handle(ctx: Ctx): Promise<Response | undefined> {
		const path = ctx.path.slice(prefix.length);
		const generic = /^\/symbols\/generic\/([^/]+)(\/inspect)?$/.exec(path);
		if (ctx.method === "GET" && generic) {
			const id = decodeURIComponent(generic[1]);
			const object = symbolObject(id);
			const managed = managedSymbolType(id);
			if (!object && !managed) return notFound("MapRenderingSymbolService", "Symbol");
			const color = safeColor(object?.displayMetadata.icon.blueprint.color);
			if (generic[2])
				return json(object ? { id, type: "svg", objectTypeRid: object.rid, color } : { id, type: "managed", metadata: managed?.metadata, versions: managed?.versions.length });
			const size = Math.min(Math.max(Number(ctx.url.searchParams.get("size")) || 32, 8), 256);
			return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="${color}" stroke="#ffffff" stroke-width="3"/></svg>`, { headers: { "content-type": "image/svg+xml", "cache-control": "private, max-age=300" } });
		}
		const sdf = /^\/symbols\/sdf\/(single|multi|inspect)\/([^/]+)$/.exec(path);
		if (ctx.method === "GET" && sdf) {
			const id = decodeURIComponent(sdf[2]);
			const file = symbolFile(id);
			if (!file) return notFound("MapRenderingSymbolService", "Symbol");
			const result = symbolSdf(file.content, sdf[1] === "multi");
			if (!result) return notFound("MapRenderingSymbolService", "Symbol");
			if (sdf[1] === "inspect") return json({ id, width: result.width, height: result.height, radius: result.radius });
			return new Response(result.png, { headers: { "content-type": "image/png", "cache-control": "private, max-age=300" } });
		}
		if (ctx.method !== "PUT" && ctx.method !== "POST") return;
		if (
			ctx.method === "POST" &&
			path !== "/renderer-set/stored/create" &&
			path !== "/renderer-set/defaults/update"
		)
			return;
		if (
			ctx.method === "PUT" &&
			![
				"/render",
				"/renderV2",
				"/renderMetadata",
				"/styleMetadata",
				"/propertyParameterCompatibility",
				"/bulkCheckMrsCompatibility",
				"/loadFunctionRendererSpecs",
				"/searchObjectTypes",
				"/searchInterfaceTypes",
				"/searchRenderers",
				"/renderer-v2/search",
				"/renderer-v2/load",
				"/renderer-v2/list/versions",
				"/renderer-set/load",
				"/renderer-set/loadBulk",
				"/symbols/objects/icons",
				"/symbols/types/search",
				"/symbols/types/searchV2",
				"/symbols/types/load",
				"/symbols/types/resolve",
			].includes(path)
		)
			return;
		const body = await ctx.body();
		if (!body || typeof body !== "object" || Array.isArray(body))
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "MapRenderingService:InvalidRequest",
				},
				{ status: 400 },
			);
		if (ctx.method === "POST") {
			if (path === "/renderer-set/stored/create") {
				if (body.parentRid && !byRid(body.parentRid))
					return notFound("MapRenderingSetService", "Parent");
				if (!validDefinition(body.definition ?? body.rendererSet))
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "MapRenderingSetService:InvalidDefinition",
						},
						{ status: 400 },
					);
				const rid = `ri.map-rendering-service.main.renderer-set.${crypto.randomUUID()}`;
				stored.set(rid, structuredClone(body.definition ?? body.rendererSet));
				saveStored();
				return json({ rid, createdBy: me.id });
			}
			if (path === "/renderer-set/defaults/update") {
				if (!currentUser().isAdmin) return permissionDenied();
				const update = body.definition ?? body.rendererSet;
				const inputType = body.inputType ?? update?.inputType;
				if (!inputType || !validDefinition(update))
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "MapRenderingSetService:InvalidDefinition",
						},
						{ status: 400 },
					);
				defaults.set(defaultsKey(inputType), structuredClone(update));
				saveDefaults();
				return new Response(null, { status: 204 });
			}
			return;
		}
		if (path === "/renderer-set/loadBulk") {
			if (body.refs !== undefined && !Array.isArray(body.refs))
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MapRenderingSetService:InvalidReferences",
					},
					{ status: 400 },
				);
			const sets = [];
			for (const ref of body.refs ?? []) {
				const response = await this.handle({
					...ctx,
					path: `${prefix}/renderer-set/load`,
					body: async () => ({ ...body, ref }),
				});
				if (!response) return;
				if (!response.ok) return response;
				sets.push(await response.json());
			}
			return json({ sets });
		}
		if (path === "/loadFunctionRendererSpecs") {
			const requested = (
				Array.isArray(body.functions)
					? body.functions
					: body.functionRid
						? [{ functionRid: body.functionRid, version: body.version }]
						: []
			).map((entry: unknown) =>
				typeof entry === "string"
					? { rid: entry, version: undefined }
					: {
							rid:
								(entry as { functionRid?: string; rid?: string })
									?.functionRid ?? (entry as { rid?: string })?.rid,
							version: (entry as { version?: string })?.version,
						},
			);
			const specs = [];
			for (const { rid, version } of requested) {
				const record = typeof rid === "string" ? getFunctionRecord(rid) : undefined;
				const resolvedVersion = version ?? record?.specs[0]?.version;
				const spec =
					record && resolvedVersion
						? getFunctionSpec(rid, resolvedVersion)
						: undefined;
				if (!record || !spec)
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "MapRenderingService:FunctionNotFound",
							parameters: { functionRid: rid ?? null, version: version ?? null },
						},
						{ status: 404 },
					);
				specs.push({
					functionRid: record.functionRid,
					version: spec.version,
					displayName: record.displayName,
					description: record.description,
					inputs: spec.inputs ?? [],
					locator: spec.locator ?? null,
					spec,
				});
			}
			return json({ specs });
		}
		if (path === "/propertyParameterCompatibility") {
			const input = body.inputType;
			const object =
				input?.type === "objectType" ? objectOf(input.objectType) : undefined;
			const types = Array.isArray(body.parameterTypes)
				? body.parameterTypes
				: [];
			return json({
				parameterTypes: types.map((type: unknown) =>
					compatibleInputs(object, type),
				),
			});
		}
		if (path === "/bulkCheckMrsCompatibility") {
			const check = (rids: unknown, known: boolean) =>
				Object.fromEntries(
					(Array.isArray(rids) ? rids : []).flatMap((rid: string) => {
						const object = known ? objectOf(rid) : undefined;
						return [
							[
								rid,
								{ compatibility: object ? compatibility(object) : "NEVER" },
							],
						];
					}),
				);
			return json({
				objectTypes: check(body.objectTypes, true),
				interfaceTypes: check(body.interfaceTypes, false),
				objectSets: {},
			});
		}
		if (path === "/renderer-set/load") {
			const definition = definitionOf(body.ref);
			if (!definition) return notFound("MapRenderingSetService", "RendererSet");
			return json(loadedSet(definition, body.ref));
		}
		if (path === "/renderer-v2/search" || path === "/searchRenderers") {
			const input = body.inputType?.objectType;
			const matches = seedRenderers().filter(
				(r) => !input || r.inputType.objectType === input,
			);
			const offset = Math.max(0, Number(body.pageToken) || 0);
			const size = Math.max(1, Math.min(500, Number(body.pageSize) || 100));
			const renderers = matches.slice(offset, offset + size);
			return json({ values: renderers, renderers, functions: [], nextPageToken: offset + size < matches.length ? String(offset + size) : null });
		}
		if (path === "/renderer-v2/load") {
			const catalog = new Map(seedRenderers().map((renderer) => [renderer.rid, renderer]));
			const refs = Array.isArray(body.renderers) ? body.renderers : [];
			return json({ renderers: refs.map((ref: { rid: string; version?: string } | string) => {
				const renderer = catalog.get(typeof ref === "string" ? ref : ref?.rid);
				if (!renderer || (typeof ref !== "string" && ref.version && ref.version !== renderer.version)) return null;
				return renderer;
			}) });
		}
		if (path === "/renderer-v2/list/versions") {
			const found = seedRenderers().find(
				(r) => r.rid === (body.rid ?? body.renderer?.rid),
			);
			if (!found) return notFound("MapRenderingRendererV2Service", "Renderer");
			const versions = [found.version].slice(Math.max(0, Number(body.pageToken) || 0));
			return json({ ...page, values: versions, versions });
		}
		if (path === "/searchObjectTypes" || path === "/searchInterfaceTypes") {
			const term = String(body.query ?? body.searchText ?? "").toLowerCase();
			const all = path === "/searchObjectTypes" ? allObjectTypes() : customInterfaceTypes();
			const filtered = all.filter((item) => !term || String(item.apiName ?? item.rid).toLowerCase().includes(term) || String(item.displayMetadata?.displayName ?? "").toLowerCase().includes(term));
			const offset = Math.max(0, Number(body.pageToken) || 0);
			const size = Math.max(1, Math.min(500, Number(body.pageSize ?? body.limit) || 100));
			const values = filtered.slice(offset, offset + size);
			const nextPageToken = offset + size < filtered.length ? String(offset + size) : null;
			return json({ values, [path === "/searchObjectTypes" ? "objectTypes" : "interfaceTypes"]: values, totalResults: filtered.length, nextPageToken });
		}
		if (path === "/styleMetadata" || path === "/renderMetadata") {
			const metadata = (item: OntologyObject) => ({
				objectTypeRid: item.rid,
				compatibility: compatibility(item),
				properties: item.propertyTypes,
				styleValuePropertiesV2: Object.fromEntries(Object.entries(propertyKinds).map(([kind, types]) => [kind, Object.fromEntries(Object.values(item.propertyTypes).filter((property) => types.includes(property.type.type)).map((property) => [property.rid, { hasCorrectValueType: true }]))])),
			});
			const objects = (Array.isArray(body.objectTypes) ? body.objectTypes : []).flatMap((rid: string) => {
				const item = objectOf(rid);
				return item ? [[rid, metadata(item)]] : [];
			});
			const interfaces = (Array.isArray(body.interfaceTypes) ? body.interfaceTypes : []).flatMap((rid: string) => {
				const item = customInterfaceTypes().find((entry) => entry.rid === rid);
				return item ? [[rid, { interfaceTypeRid: rid, properties: item.propertiesV3, styleValuePropertiesV2: {} }]] : [];
			});
			return json({ objectTypes: Object.fromEntries(objects), interfaceTypes: Object.fromEntries(interfaces) });
		}
		if (path === "/symbols/objects/icons")
			return json({
				icons: Array.isArray(body.objects)
					? body.objects.map((object: { rid?: string }) => {
							const type = objectTypeOfObject(object?.rid);
							if (!type) return null;
							return {
								result: {
									type: "icon",
									icon: {
										symbol: {
											type: "generic",
											generic: `${symbolPrefix}${type.apiName}`,
										},
									},
								},
							};
						})
					: [],
			});
		if (path === "/symbols/types/search" || path === "/symbols/types/searchV2") {
			const query = String(body.query ?? body.text ?? "").trim().toLowerCase();
			const matches = (value: string) => value.toLowerCase().includes(query);
			const seeded = allSymbolTypes().filter((item) => matches(item.displayName) || matches(item.id));
			const managed = managedSymbolTypes().flatMap((item) => {
				const apiName = typeof item.metadata.apiName === "string" ? item.metadata.apiName : "";
				if (!matches(item.metadata.displayName) && !matches(item.id) && !matches(apiName)) return [];
				return [managedView(item)];
			});
			const all = [...seeded, ...managed];
			const limit = Math.max(1, Math.min(500, Math.trunc(Number(body.limit ?? body.pageSize)) || 100));
			const offset = Math.max(0, Math.trunc(Number(body.pageToken)) || 0);
			const symbolTypes = all.slice(offset, offset + limit);
			return json({ values: symbolTypes, symbolTypes, results: symbolTypes, nextPageToken: offset + limit < all.length ? String(offset + limit) : null });
		}
		if (path === "/symbols/types/load") {
			const requested = Array.isArray(body.symbolTypes) ? body.symbolTypes : [];
			return json({ symbolTypes: requested.map((ref: unknown) => loadSymbolType(ref) ?? null) });
		}
		if (path === "/symbols/types/resolve") {
			const resolved = loadSymbolType(body.symbolType ?? body.id);
			return resolved ? json(resolved.definition) : notFound("MapRenderingSymbolTypeService", "SymbolType");
		}
		if (path === "/render" || path === "/renderV2")
			return json(await executeRender(body));
		return;
	},
} satisfies Service;

export default service;

export const activitySymbolRoutes = {
	name: "map-rendering-activity-symbols",
	prefix: "/activity/api/symbols",
	handle: (ctx: Ctx) => service.handle({ ...ctx, path: `${prefix}/symbols${ctx.path.slice("/activity/api/symbols".length)}` }),
} satisfies Service;

export const [
	renderRoute,
	renderV2Route,
	renderMetadataRoute,
	styleMetadataRoute,
	propertyCompatibilityRoute,
	mrsCompatibilityRoute,
	functionSpecsRoute,
	objectTypesRoute,
	interfaceTypesRoute,
	rendererSearchRoute,
	rendererV2Routes,
	setRoutes,
	symbolRoutes,
] = [
	"/render",
	"/renderV2",
	"/renderMetadata",
	"/styleMetadata",
	"/propertyParameterCompatibility",
	"/bulkCheckMrsCompatibility",
	"/loadFunctionRendererSpecs",
	"/searchObjectTypes",
	"/searchInterfaceTypes",
	"/searchRenderers",
	"/renderer-v2",
	"/renderer-set",
	"/symbols",
].map(
	(path) =>
		({
			name: `map-rendering-service${path}`,
			prefix: `${prefix}${path}`,
			handle: (ctx: Ctx) => service.handle(ctx),
		}) satisfies Service,
);
