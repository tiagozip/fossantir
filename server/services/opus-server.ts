import { assertAccess, WRITE } from "../lib/access";
import dark from "../data/basemaps/dark.json";
import liberty from "../data/basemaps/liberty.json";
import { kvGet, kvSet } from "../db";
import { invalidArgument } from "../lib/conjure";
import { currentUser, LEGACY_USER_ID } from "../lib/current-user";
import { byRid, me, now, org, resources } from "../lib/store";
import { json, type Ctx, type Service } from "../router";
import { googleTilesEnabled } from "./google-tiles";
import { allObjectTypes } from "./ontology-metadata";
import { handleTiles } from "./opus-tiles";
import videoConfig from "./video-config";

type Basemap =
	| { type: "mapbox"; mapbox: { id: string; useAsDefault?: boolean } }
	| { type: "raster"; raster: { id: string; useAsDefault?: boolean } };

type Template = {
	metadata: {
		rid: string;
		name: string;
		parentFolderRid?: string;
		moduleRid?: string;
		createdBy: string;
		createdAt: string;
		updatedAt: string;
	};
	definition: Record<string, unknown>;
};

const mapDefinition = (rid: string) =>
	kvGet<Record<string, unknown>>("opus-map", rid);
const templateDefinition = (rid: string) =>
	kvGet<Record<string, unknown>>("opus-map-template", rid);
const normalizeTemplateDefinition = (definition: Record<string, unknown>) => ({
	parameters: {},
	consumableObjectTypes: [],
	layers: {},
	layerGroups: {},
	styles: {},
	flyTo: { type: "auto" },
	ui: { leftPanel: "LAYERS", isTimelineOpen: false },
	...structuredClone(definition),
});
const templateView = async (rid: string): Promise<Template | undefined> => {
	const definition = await templateDefinition(rid);
	const resource = byRid(rid);
	if (!definition || !resource) return undefined;
	const link = await kvGet<{ moduleRid: string }>("opus-map-template-module", rid);
	return {
		metadata: {
			rid,
			...(link ? { moduleRid: link.moduleRid } : {}),
			name: resource.name,
			parentFolderRid: resource.parent ?? undefined,
			createdBy: resource.createdBy,
			createdAt: resource.createdAt,
			updatedAt: resource.updatedAt,
		},
		definition: normalizeTemplateDefinition(definition),
	};
};

const mapNotFound = () =>
	json(
		{ errorCode: "NOT_FOUND", errorName: "MapServiceV2:MapNotFound" },
		{ status: 404 },
	);

const mapView = async (rid: string) => {
	const definition = await mapDefinition(rid);
	const resource = byRid(rid);
	if (!definition || !resource) return undefined;
	return {
		map: {
			rid,
			name: resource.name,
			parentFolderRid: resource.parent,
			createdBy: resource.createdBy,
			createdAt: resource.createdAt,
			lastModifiedBy: me.id,
			lastModifiedAt: resource.updatedAt,
			definition,
		},
	};
};

const createMap = async (name: string, parent: string, definition: unknown) => {
	const rid = `ri.opus.main.map.${crypto.randomUUID()}`;
	const stamp = now();
	await kvSet("opus-map", rid, structuredClone(definition));
	resources.push({
		rid,
		name,
		type: "opus-map",
		parent,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	return rid;
};

const handleMap = async (ctx: Ctx, path: string) => {
	const match = path.match(/^\/map-v2(?:\/([^/]+)(\/duplicate)?)?$/);
	if (!match) return undefined;
	const rid = match[1] ? decodeURIComponent(match[1]) : undefined;
	if (!rid) {
		if (ctx.method !== "POST") return undefined;
		const body = await ctx.body();
		const parent = byRid(body?.parentFolderRid);
		if (!parent || !["compass-folder", "compass-project"].includes(parent.type))
			return json(
				{ errorCode: "NOT_FOUND", errorName: "MapServiceV2:FolderNotFound" },
				{ status: 404 },
			);
		if (!body?.map || typeof body.map !== "object")
			return json(
				{ errorCode: "INVALID_ARGUMENT", errorName: "MapServiceV2:InvalidMap" },
				{ status: 400 },
			);
		return json({
			mapRid: await createMap(
				String(body.name ?? "Untitled map"),
				parent.rid,
				body.map,
			),
		});
	}
	const existing = await mapView(rid);
	if (!existing) return mapNotFound();
	if (match[2]) {
		if (ctx.method !== "POST") return undefined;
		const body = await ctx.body();
		const parent =
			byRid(body?.parentFolderRid) ?? byRid(existing.map.parentFolderRid ?? "");
		if (!parent) return mapNotFound();
		return json({
			mapRid: await createMap(
				String(body?.name ?? `${existing.map.name} (copy)`),
				parent.rid,
				existing.map.definition,
			),
		});
	}
	if (ctx.method === "GET") return json(existing);
	if (ctx.method !== "PUT") return undefined;
	const body = await ctx.body();
	if (!body?.map || typeof body.map !== "object")
		return json(
			{ errorCode: "INVALID_ARGUMENT", errorName: "MapServiceV2:InvalidMap" },
			{ status: 400 },
		);
	await kvSet("opus-map", rid, structuredClone(body.map));
	const resource = byRid(rid);
	if (resource) resource.updatedAt = now();
	return new Response(null, { status: 204 });
};
const opusUserId = () => {
	const caller = currentUser();
	return caller.id === LEGACY_USER_ID ? me.id : caller.id;
};
const loadUserSettings = async (userId = opusUserId()) =>
	(await kvGet<Record<string, unknown>>("opus-user-settings", userId)) ?? {};
const saveUserSettings = async (
	userId: string,
	value: Record<string, unknown>,
) => {
	await kvSet("opus-user-settings", userId, value);
};
const getConfigs = async () => new Map<string, Record<string, unknown>>(Object.entries((await kvGet<Record<string, Record<string, unknown>>>("opus-server", "configs")) ?? {}));
const saveConfigs = async (map: Map<string, Record<string, unknown>>) => kvSet("opus-server", "configs", Object.fromEntries(map));
const streetAttribution =
	'<a href="https://openfreemap.org/">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
const satelliteAttribution =
	'Imagery © <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community';
const streetMaps = [
	{ id: "openfreemap-liberty", name: "Streets", style: liberty },
	{ id: "openfreemap-dark", name: "Dark", style: dark },
].map(({ id, name, style }) => ({
	type: "mapbox",
	mapbox: {
		id,
		name,
		attribution: streetAttribution,
		mapboxSource: {
			...style.sources,
			"mapbox-language-bypass": {
				type: "vector",
				url: "mapbox://mapbox.mapbox-streets-v8",
			},
		},
		mapboxGlyphs: style.glyphs,
		mapboxDisplay: (style.layers as Array<Record<string, unknown>>).flatMap(
			(layer) => {
				const layout = layer.layout as Record<string, unknown> | undefined;
				const paint = layer.paint as Record<string, unknown> | undefined;
				if (layer.type === "symbol" && !layout?.["text-field"]) return [];
				if (paint?.["fill-pattern"] && !paint["fill-color"]) return [];
				return [
					{
						...layer,
						...(layout
							? {
									layout: Object.fromEntries(
										Object.entries(layout).filter(
											([key]) => !key.startsWith("icon-"),
										),
									),
								}
							: {}),
						...(paint
							? {
									paint: Object.fromEntries(
										Object.entries(paint).filter(
											([key]) =>
												!key.endsWith("-pattern") && !key.startsWith("icon-"),
										),
									),
								}
							: {}),
					},
				];
			},
		),
	},
}));
const satelliteSource = {
	type: "raster",
	tiles: [
		"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
	],
	tileSize: 256,
	minzoom: 0,
	maxzoom: 19,
	attribution: satelliteAttribution,
};
const satelliteBasemap = {
	type: "raster",
	raster: {
		id: "eox-satellite",
		name: "Satellite",
		attribution: satelliteAttribution,
		tileUrl: {
			sourceUrls: satelliteSource.tiles,
			minZoom: satelliteSource.minzoom,
			maxZoom: satelliteSource.maxzoom,
			tileSize: satelliteSource.tileSize,
		},
	},
};
const osmAttribution =
	'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, rendering by <a href="https://maps.eox.at/">EOX</a>';
const osmBasemap = {
	type: "raster",
	raster: {
		id: "eox-openstreetmap",
		name: "OpenStreetMap",
		attribution: osmAttribution,
		tileUrl: {
			sourceUrls: [
				"https://tiles.maps.eox.at/wmts/1.0.0/osm_3857/default/g/{z}/{y}/{x}.jpg",
			],
			minZoom: 0,
			maxZoom: 18,
			tileSize: 256,
		},
	},
};
const googleAttribution =
	'Imagery © <a href="https://www.google.com/maps">Google</a>';
const googleRaster = (id: string, name: string, tileUrl: string) => ({
	type: "raster",
	raster: {
		id,
		name,
		attribution: googleAttribution,
		tileUrl: {
			sourceUrls: [tileUrl],
			minZoom: 0,
			maxZoom: 21,
			tileSize: 256,
		},
	},
});
const satelliteMaps = googleTilesEnabled()
	? [
			googleRaster(
				"eox-satellite",
				"Satellite",
				"/fossantir/tiles/google/satellite/{z}/{x}/{y}",
			),
			googleRaster(
				"google-hybrid",
				"Satellite with labels",
				"/fossantir/tiles/google/hybrid/{z}/{x}/{y}",
			),
			osmBasemap,
		]
	: [satelliteBasemap, osmBasemap];
const defaults: Record<string, Record<string, unknown>> = {
	map: {
		disableDefaultMapboxBaseMaps: true,
		customBaseMaps: [...streetMaps, ...satelliteMaps],
		apiKeys: {},
	},
	vertex: { autosaveDelay: 0, autosaveMaxCount: 0 },
};

type PublishConfigs = Record<string, Record<string, Record<string, never>>>;

const projectOf = (rid: string) => {
	let current = byRid(rid);
	while (current) {
		if (current.type === "compass-project") return current.rid;
		current = current.parent ? byRid(current.parent) : undefined;
	}
	return undefined;
};

const loadPublishConfigs = async (orgRid: string) => {
	const effective: PublishConfigs = {};
	for (const objectType of allObjectTypes()) {
		const projectRid = projectOf(objectType.datasetRid);
		if (projectRid) effective[objectType.rid] = { [projectRid]: {} };
	}
	const overrides = await kvGet<PublishConfigs>("opus-publish-config", orgRid);
	return { ...effective, ...overrides };
};

const savePublishConfig = async (
	orgRid: string,
	objectTypeRid: string,
	locations: Record<string, Record<string, never>>,
) => {
	const overrides =
		(await kvGet<PublishConfigs>("opus-publish-config", orgRid)) ?? {};
	overrides[objectTypeRid] = locations;
	await kvSet("opus-publish-config", orgRid, overrides);
};

const publishLocationsOf = (body: unknown) => {
	if (Array.isArray(body)) return body;
	if (!body || typeof body !== "object") return undefined;
	const record = body as Record<string, unknown>;
	const nested = record.publishLocations ?? record.projectRids;
	if (Array.isArray(nested)) return nested;
	if (nested && typeof nested === "object") return Object.keys(nested);
	return Object.keys(record);
};

export default {
	name: "opus-server",
	prefix: "/opus-server/api",
	async handle(ctx: Ctx) {
		const path = ctx.path.slice("/opus-server/api".length);
		if (/^\/config(?:\/version|\/observations(?:-by-namespace)?|\/v[23]\/streams?(?:-namespaced)?\/[^/]+)?$/.test(path))
			return videoConfig.handle({ ...ctx, path: `${videoConfig.prefix}${path.slice("/config".length)}` });
		const config = path.match(/^\/config\/(map|vertex)(?:\/org\/([^/]+))?$/);
		if (config) {
			const kind = config[1];
			const organization = config[2] ? decodeURIComponent(config[2]) : org.rid;
			if (organization !== org.rid)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "ConfigService:OrganizationNotFound",
					},
					{ status: 404 },
				);
			const key = `${kind}/${organization}`;
			if (ctx.method === "GET") {
				const configs = await getConfigs();
				const value = { ...defaults[kind], ...configs.get(key) };
				const currentSettings = await loadUserSettings();
				const preferred = currentSettings.basemapId;
				if (kind === "map" && !config[2] && typeof preferred === "string") {
					const basemaps = value.customBaseMaps as Basemap[];
					if (
						basemaps?.some(
							(entry) =>
								(entry.type === "mapbox" ? entry.mapbox : entry.raster)?.id ===
								preferred,
						)
					)
						value.customBaseMaps = basemaps.map((entry) => ({
							...entry,
							[entry.type]: {
								...(entry.type === "mapbox" ? entry.mapbox : entry.raster),
								useAsDefault:
									(entry.type === "mapbox" ? entry.mapbox : entry.raster).id ===
									preferred,
							},
						}));
				}
				return json(value);
			}
			if (ctx.method === "PUT" && config[2]) {
				if (!currentUser().isAdmin)
					return json(
						{
							errorCode: "PERMISSION_DENIED",
							errorName: "ConfigService:PermissionDenied",
						},
						{ status: 403 },
					);
				const body = await ctx.body();
				if (!body || typeof body !== "object" || Array.isArray(body))
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "ConfigService:InvalidConfig",
						},
						{ status: 400 },
					);
				const configs = await getConfigs();
				configs.set(key, body);
				await saveConfigs(configs);
				return new Response(null, { status: 204 });
			}
			return undefined;
		}
		if (path === "/config/object-type-rid" && ctx.method === "GET") {
			const configured = await loadPublishConfigs(org.rid);
			return json(
				Object.keys(configured).filter(
					(objectTypeRid) => Object.keys(configured[objectTypeRid]).length > 0,
				),
			);
		}
		const objectTypeConfig = path.match(/^\/config\/object-type\/([^/]+)$/);
		if (objectTypeConfig && ctx.method === "GET") {
			const configured = await loadPublishConfigs(org.rid);
			return json(configured[decodeURIComponent(objectTypeConfig[1])] ?? {});
		}
		const publishConfig = path.match(
			/^\/config\/publish-config\/([^/]+)(?:\/([^/]+))?$/,
		);
		if (publishConfig) {
			const organization = decodeURIComponent(publishConfig[1]);
			const objectTypeRid = publishConfig[2]
				? decodeURIComponent(publishConfig[2])
				: undefined;
			if (organization !== org.rid)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "ConfigService:OrganizationNotFound",
					},
					{ status: 404 },
				);
			if (!objectTypeRid && ctx.method === "GET")
				return json(await loadPublishConfigs(organization));
			if (objectTypeRid && ctx.method !== "GET") {
				if (!currentUser().isAdmin)
					return json(
						{
							errorCode: "PERMISSION_DENIED",
							errorName: "ConfigService:PermissionDenied",
						},
						{ status: 403 },
					);
				if (ctx.method === "DELETE") {
					await savePublishConfig(organization, objectTypeRid, {});
					return new Response(null, { status: 204 });
				}
				if (ctx.method === "PUT") {
					const projectRids = publishLocationsOf(await ctx.body());
					if (
						!allObjectTypes().some((objectType) => objectType.rid === objectTypeRid) ||
						!projectRids ||
						projectRids.some(
							(projectRid) =>
								typeof projectRid !== "string" ||
								byRid(projectRid)?.type !== "compass-project",
						)
					)
						return json(
							{
								errorCode: "INVALID_ARGUMENT",
								errorName: "ConfigService:InvalidPublishConfig",
							},
							{ status: 400 },
						);
					await savePublishConfig(
						organization,
						objectTypeRid,
						Object.fromEntries(projectRids.map((projectRid) => [projectRid, {}])),
					);
					return new Response(null, { status: 204 });
				}
			}
			return undefined;
		}
		if (path === "/config/user/basemap" && ctx.method === "PUT") {
			const body = await ctx.body();
			const configs = await getConfigs();
			const config = { ...defaults.map, ...configs.get(`map/${org.rid}`) };
			const basemaps = config.customBaseMaps as Basemap[];
			if (
				typeof body?.basemapId !== "string" ||
				!basemaps?.some(
					(entry) =>
						(entry.type === "mapbox" ? entry.mapbox : entry.raster)?.id ===
						body?.basemapId,
				)
			)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "ConfigService:UnknownBasemap",
					},
					{ status: 400 },
				);
			const userId = opusUserId();
			const currentSettings = await loadUserSettings(userId);
			await saveUserSettings(userId, {
				...currentSettings,
				basemapId: body.basemapId,
			});
			return new Response(null, { status: 204 });
		}
		if (path === "/config/user") {
			const userId = opusUserId();
			const currentSettings = await loadUserSettings(userId);
			if (ctx.method === "GET") return json(currentSettings.settings ?? {});
			if (ctx.method !== "PUT") return undefined;
			const body = await ctx.body();
			if (!body || typeof body !== "object" || Array.isArray(body))
				return invalidArgument();
			const incoming =
				body.settings &&
				typeof body.settings === "object" &&
				!Array.isArray(body.settings)
					? (body.settings as Record<string, unknown>)
					: Object.keys(body).length > 0 && !Object.hasOwn(body, "settings")
						? (body as Record<string, unknown>)
						: undefined;
			if (incoming) {
				await saveUserSettings(userId, {
					...currentSettings,
					settings: incoming,
				});
			}
			return new Response(null, { status: 204 });
		}
		const tiles = await handleTiles(ctx, path);
		if (tiles) return tiles;
		const map = await handleMap(ctx, path);
		if (map) return map;
		const template = path.match(
			/^\/map-template-v2(?:\/([^/]+)(?:\/(duplicate|duplicate-for-module))?)?$/,
		);
		if (!template) return undefined;
		const rid = template[1] ? decodeURIComponent(template[1]) : undefined;
		const existing = rid ? await templateView(rid) : undefined;
		if (rid && !existing)
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "MapTemplateServiceV2:MapTemplateNotFound",
				},
				{ status: 404 },
			);
		if (existing && !template[2] && ctx.method === "GET") return json(existing);
		if (
			(ctx.method === "POST" && (!rid || template[2])) ||
			(ctx.method === "PUT" && existing && !template[2])
		) {
			const body = await ctx.body();
			if (!body || typeof body !== "object" || Array.isArray(body))
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MapTemplateServiceV2:InvalidRequest",
					},
					{ status: 400 },
				);
			const definition = body.mapTemplate ?? existing?.definition;
			if (
				!definition ||
				typeof definition !== "object" ||
				Array.isArray(definition)
			)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MapTemplateServiceV2:InvalidMapTemplate",
					},
					{ status: 400 },
				);
			const forModule = template[2] === "duplicate-for-module";
			const parentModule =
				typeof body.parentFolderRid === "string" &&
				(byRid(body.parentFolderRid)?.type as string | undefined) === "module"
					? byRid(body.parentFolderRid)
					: undefined;
			const moduleRid =
				parentModule?.rid ??
				(typeof body.moduleRid === "string" ? body.moduleRid : undefined);
			const moduleResource = moduleRid ? byRid(moduleRid) : undefined;
			if (
				forModule &&
				moduleRid &&
				(moduleResource?.type as string | undefined) !== "module"
			)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "MapTemplateServiceV2:ModuleNotFound",
					},
					{ status: 404 },
				);
			const parentFolderRid =
				(parentModule ? parentModule.parent : body.parentFolderRid) ??
				(forModule ? moduleResource?.parent : undefined) ??
				existing?.metadata.parentFolderRid;
			if (parentFolderRid) {
				const parent = byRid(parentFolderRid);
				if (
					!parent ||
					!["compass-folder", "compass-project"].includes(parent.type)
				)
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "MapTemplateServiceV2:FolderNotFound",
						},
						{ status: 404 },
					);
			}
			if (parentModule && parentFolderRid) await assertAccess(parentFolderRid, WRITE);
			const updating = ctx.method === "PUT";
			const mapTemplateRid =
				updating && rid
					? rid
					: `ri.opus.main.map-template.${crypto.randomUUID()}`;
			const timestamp = now();
			const normalized = normalizeTemplateDefinition(
				definition as Record<string, unknown>,
			);
			await kvSet("opus-map-template", mapTemplateRid, normalized);
			if ((forModule || parentModule) && moduleRid)
				await kvSet("opus-map-template-module", mapTemplateRid, { moduleRid });
			const existingResource = byRid(mapTemplateRid);
			if (existingResource) {
				if (typeof body.name === "string" && body.name.trim())
					existingResource.name = body.name.trim();
				if (parentFolderRid) existingResource.parent = parentFolderRid;
				existingResource.updatedAt = timestamp;
			} else {
				resources.push({
					rid: mapTemplateRid,
					name: String(body.name ?? existing?.metadata.name ?? "Map template"),
					type: "opus-map-template",
					parent: parentFolderRid ?? "ri.compass.main.folder.project-1",
					createdBy: me.id,
					createdAt: timestamp,
					updatedAt: timestamp,
				});
			}
			if (updating) return new Response(null, { status: 204 });
			return json({ mapTemplateRid });
		}
		return undefined;
	},
} satisfies Service;
