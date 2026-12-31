import { expect, test } from "bun:test";
import {
	branches,
	files,
	now,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import type { Ctx } from "../router";
import channelService from "../services/channel-service";
import ontology from "../services/ontology-metadata";

const dataset = (name: string) => `ri.foundry.main.dataset.${name}`;
const stamp = now();

const seed = (
	name: string,
	fields: { name: string; type: string; nullable: boolean }[],
	content: string,
) => {
	resources.push({
		rid: dataset(name),
		name,
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: stamp,
		updatedAt: stamp,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${name}-master`,
		datasetRid: dataset(name),
		parentBranchId: null,
		createdAt: stamp,
	});
	schemas.push({ datasetRid: dataset(name), branchId: "master", fields });
	const rid = `ri.foundry-catalog.main.transaction.${name}-master`;
	transactions.push({
		rid,
		datasetRid: dataset(name),
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	files.push({
		path: "data.csv",
		datasetRid: dataset(name),
		transactionRid: rid,
		sizeBytes: content.length,
		content,
	});
};

seed(
	"chs_turbines",
	[
		{ name: "turbine_id", type: "STRING", nullable: false },
		{ name: "rated_kw", type: "INTEGER", nullable: true },
	],
	"turbine_id,rated_kw\nt1,900\nt2,1200\nt3,500\n",
);
seed(
	"chs_series",
	[
		{ name: "series_pk", type: "STRING", nullable: false },
		{ name: "turbine_ref", type: "STRING", nullable: true },
		{ name: "sensor", type: "STRING", nullable: true },
	],
	"series_pk,turbine_ref,sensor\ns1,t1,rpm\ns2,t1,temp\ns3,t2,rpm\ns4,,rpm\n",
);

const call = async (
	service: typeof channelService | typeof ontology,
	prefix: string,
	method: string,
	path: string,
	body?: unknown,
	query: [string, string][] = [],
) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	for (const [key, value] of query) url.searchParams.append(key, value);
	const ctx: Ctx = {
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	};
	const response = await service.handle(ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const channel = (method: string, path: string, body?: unknown, q?: any) =>
	call(channelService, "/channel-service/api", method, path, body, q);

const propertyKey = (type: string, field: string) =>
	`ri.ontology.main.property.${type}.${field}`;

const turbineKey = (pk: string) => ({
	[propertyKey("chs_turbines", "turbine_id")]: { type: "string", string: pk },
});
const seriesKey = (pk: string) => ({
	[propertyKey("chs_series", "series_pk")]: { type: "string", string: pk },
});
const turbineId = (pk: string) =>
	`ri.phonograph2-objects.main.object.chs_turbines.${pk}`;
const typeRid = (id: string) => `ri.ontology.main.object-type.${id}`;

const configure = async (parentClasses: boolean) => {
	const classes = (name: string) => [{ kind: "timeseries", name }];
	const response = await call(
		ontology,
		"/ontology-metadata/api",
		"POST",
		"/ontology/v2/modify",
		{
			objectTypes: {
				chs_series: {
					type: "update",
					update: {
						objectType: {
							id: "chs_series",
							propertyTypes: {
								series_pk: {
									id: "series_pk",
									typeClasses: classes("timeseries_id"),
								},
								turbine_ref: {
									id: "turbine_ref",
									typeClasses: classes("timeseries_root_object_id"),
								},
								sensor: {
									id: "sensor",
									typeClasses: classes("timeseries_measure"),
								},
							},
						},
					},
				},
			},
			linkTypes: {
				chs_series_turbine: {
					type: "create",
					create: {
						linkType: {
							linkTypeId: "chs_series_turbine",
							definition: {
								type: "oneToMany",
								oneToMany: {
									cardinalityHint: "ONE_TO_MANY",
									oneSidePrimaryKeyToManySidePropertyMapping: {
										turbine_id: "turbine_ref",
									},
									objectTypeIdOneSide: "chs_turbines",
									objectTypeIdManySide: "chs_series",
									manyToOneLinkMetadata: {
										apiName: "turbine",
										displayMetadata: {
											displayName: "Turbine",
											pluralDisplayName: "Turbines",
										},
										typeClasses: parentClasses
											? [{ kind: "hierarchy", name: "parent" }]
											: [],
									},
									oneToManyLinkMetadata: {
										apiName: "series",
										displayMetadata: {
											displayName: "Series",
											pluralDisplayName: "Series",
										},
									},
								},
							},
						},
					},
				},
			},
		},
	);
	expect(response.status).toBe(200);
};

test("series type classes are stored on the property types", async () => {
	await configure(true);
	const response = await call(
		ontology,
		"/ontology-metadata/api",
		"POST",
		"/ontology/ontology/bulkLoadEntities",
		{ objectTypes: [{ identifier: { objectTypeId: "chs_series" } }] },
	);
	const { objectTypes } = await response.json();
	const properties = objectTypes[0].objectType.propertyTypes;
	expect(properties[propertyKey("chs_series", "sensor")].typeClasses).toEqual([
		{ kind: "timeseries", name: "timeseries_measure" },
	]);
	const loaded = await call(
		ontology,
		"/ontology-metadata/api",
		"POST",
		"/ontology/ontology/bulkLoadEntities",
		{ linkTypes: [{ identifier: { linkTypeId: "chs_series_turbine" } }] },
	);
	const link = (await loaded.json()).linkTypes[0].linkType;
	expect(
		link.definition.oneToMany.manyToOneLinkMetadata.typeClasses,
	).toEqual([{ kind: "hierarchy", name: "parent" }]);
});

test("channel metadata lists series channels next to constants", async () => {
	const response = await channel("GET", "/metadata/v1/channels", undefined, [
		["rootObjectTypeIds", "chs_turbines"],
		["rootObjectTypeIds", "chs_series"],
	]);
	const { channelsByRootObjectType } = await response.json();
	expect(channelsByRootObjectType.chs_turbines.channels).toEqual([
		{
			type: "constant",
			constant: { channelId: "rated_kw", dataType: "double" },
		},
		{ type: "series", series: { channelId: "rpm", isEnum: false } },
		{ type: "series", series: { channelId: "temp", isEnum: false } },
	]);
	expect(channelsByRootObjectType.chs_series.channels).toEqual([]);
	const roots = await (await channel("GET", "/metadata/v1/root-objects")).json();
	expect(roots.rootObjectTypeIds).toContain("chs_turbines");
});

test("object channel metadata includes the series an object owns", async () => {
	const response = await channel("POST", "/metadata/v1/channels", {
		rootObjects: [
			{ objectTypeRid: typeRid("chs_turbines"), objectPrimaryKey: turbineKey("t1") },
			{ objectTypeRid: typeRid("chs_turbines"), objectPrimaryKey: turbineKey("t3") },
		],
	});
	const { objectChannelMetadata } = await response.json();
	expect(
		objectChannelMetadata.map((entry: any) =>
			entry.channels.map((item: any) => item.channelId),
		),
	).toEqual([["rated_kw", "rpm", "temp"], ["rated_kw"]]);
});

test("object resolution returns series channel resolutions", async () => {
	const response = await channel("POST", "/resolution/v2/objects", {
		channelIds: ["rpm", "temp", "rated_kw", "missing"],
		rootObjectIds: [turbineId("t1"), turbineId("t2"), turbineId("t3")],
	});
	const { resolutions } = await response.json();
	expect(resolutions[turbineId("t1")].rpm).toEqual({
		type: "seriesChannelResolutionV2",
		seriesChannelResolutionV2: {
			resolutionInformation: {
				type: "legacySeriesChannelResolution",
				legacySeriesChannelResolution: {
					seriesObjectTypeId: "chs_series",
					seriesId: "s1",
					isEnum: false,
					seriesObjectRid: "ri.phonograph2-objects.main.object.chs_series.s1",
				},
			},
		},
	});
	expect(
		resolutions[turbineId("t1")].temp.seriesChannelResolutionV2
			.resolutionInformation.legacySeriesChannelResolution.seriesId,
	).toBe("s2");
	expect(Object.keys(resolutions[turbineId("t2")]).sort()).toEqual([
		"rated_kw",
		"rpm",
	]);
	expect(Object.keys(resolutions[turbineId("t3")])).toEqual(["rated_kw"]);
});

test("object set resolution includes series channels", async () => {
	const response = await channel("POST", "/resolution/v2/object-set-v2", {
		channelIds: ["rpm"],
		objectSet: { type: "base", base: { objectTypeId: "chs_turbines" } },
	});
	const { resolutions } = await response.json();
	expect(Object.keys(resolutions[turbineId("t1")])).toEqual(["rpm"]);
	expect(Object.keys(resolutions[turbineId("t3")])).toEqual([]);
});

test("v3 root objects from series link back to the parent", async () => {
	const response = await channel("POST", "/resolution/v3/root-objects-from-series", {
		seriesObjects: [
			{ objectTypeRid: typeRid("chs_series"), objectPrimaryKey: seriesKey("s3") },
			{ objectTypeRid: typeRid("chs_series"), objectPrimaryKey: seriesKey("s4") },
			{ objectTypeRid: typeRid("chs_series"), objectPrimaryKey: seriesKey("zz") },
		],
	});
	const { seriesToRootObjects } = await response.json();
	expect(seriesToRootObjects[0].rootObjectResolutions).toEqual({
		type: "rootObjectResolution",
		rootObjectResolution: [
			{
				channel: "rpm",
				rootObjectId: {
					objectTypeRid: typeRid("chs_turbines"),
					objectPrimaryKey: turbineKey("t2"),
				},
			},
		],
	});
	expect(seriesToRootObjects[1].rootObjectResolutions.rootObjectResolution).toEqual([]);
	expect(seriesToRootObjects[2].rootObjectResolutions.rootObjectResolution).toEqual([]);
});

test("v2 root objects from series answer per series object", async () => {
	const response = await channel("POST", "/resolution/v2/root-objects-from-series", {
		seriesObjectsMap: {
			a: { objectTypeRid: typeRid("chs_series"), objectPrimaryKey: seriesKey("s1") },
		},
	});
	const { seriesToRootObjects } = await response.json();
	expect(seriesToRootObjects.a.map((entry: any) => entry.channel)).toEqual(["rpm"]);
	expect(
		seriesToRootObjects.a[0].rootObjectId.objectPrimaryKey,
	).toEqual(turbineKey("t1"));
});

test("object set resolution stops at 10000 objects", async () => {
	const rows = Array.from({ length: 10050 }, (_, i) => `k${i},${i}`).join("\n");
	seed(
		"chs_big",
		[
			{ name: "key", type: "STRING", nullable: false },
			{ name: "weight", type: "INTEGER", nullable: true },
		],
		`key,weight\n${rows}\n`,
	);
	const response = await channel("POST", "/resolution/v2/object-set-v2", {
		channelIds: ["weight"],
		objectSet: { type: "base", base: { objectTypeId: "chs_big" } },
	});
	const { resolutions } = await response.json();
	expect(Object.keys(resolutions).length).toBe(10000);
});
