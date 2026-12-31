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

const prefix = "/channel-service/api";
const dataset = "ri.foundry.main.dataset.channel_sensors";
const typeRid = "ri.ontology.main.object-type.channel_sensors";
const objectId = (pk: string) =>
	`ri.phonograph2-objects.main.object.channel_sensors.${pk}`;

const stamp = now();
resources.push({
	rid: dataset,
	name: "channel_sensors",
	type: "dataset",
	parent: null,
	createdBy: "test",
	createdAt: stamp,
	updatedAt: stamp,
});
const fields = [
	{ name: "sensor_id", type: "STRING", nullable: false },
	{ name: "label", type: "STRING", nullable: true },
	{ name: "temperature", type: "DOUBLE", nullable: true },
	{ name: "pressure", type: "INTEGER", nullable: true },
];
for (const id of ["master", "dev"]) {
	branches.push({
		id,
		rid: `ri.foundry-catalog.main.branch.channel_sensors-${id}`,
		datasetRid: dataset,
		parentBranchId: id === "dev" ? "master" : null,
		createdAt: stamp,
	});
	schemas.push({
		datasetRid: dataset,
		branchId: id,
		fields: id === "dev" ? fields.slice(0, 3) : fields,
	});
	const rid = `ri.foundry-catalog.main.transaction.channel_sensors-${id}`;
	transactions.push({
		rid,
		datasetRid: dataset,
		branchId: id,
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	const content =
		id === "master"
			? "sensor_id,label,temperature,pressure\ns1,alpha,20.5,101\ns2,beta,,99\n"
			: "sensor_id,label,temperature,pressure\ns1,alpha,30.5,101\n";
	files.push({
		path: "data.csv",
		datasetRid: dataset,
		transactionRid: rid,
		sizeBytes: content.length,
		content,
	});
}

const call = async (
	method: string,
	path: string,
	query: [string, string][] = [],
	body?: unknown,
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
	const response = await channelService.handle(ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const key = (value: string) => ({
	"ri.ontology.main.property.channel_sensors.sensor_id": {
		type: "string",
		string: value,
	},
});

test("root objects list only types with numeric or series channels", async () => {
	const response = await call("GET", "/metadata/v1/root-objects");
	const { rootObjectTypeIds } = await response.json();
	expect(rootObjectTypeIds).toContain("channel_sensors");
	expect(rootObjectTypeIds).not.toContain("nonexistent_object_type");
});

test("channel metadata exposes numeric non-key properties as constants", async () => {
	const response = await call("GET", "/metadata/v1/channels", [
		["rootObjectTypeIds", "channel_sensors"],
		["rootObjectTypeIds", "missing_type"],
	]);
	const data = await response.json();
	expect(
		data.channelsByRootObjectType.channel_sensors.channels.map(
			(channel: { constant: { channelId: string } }) =>
				channel.constant.channelId,
		),
	).toEqual(["temperature", "pressure"]);
	expect(data.channelsByRootObjectType.channel_sensors.isTruncated).toBe(false);
	expect(data.channelsByRootObjectType.missing_type.channels).toEqual([]);
});

test("branch argument selects the branch schema", async () => {
	const response = await call("GET", "/metadata/v1/channels", [
		["rootObjectTypeIds", "channel_sensors"],
		["branch", "dev"],
	]);
	const data = await response.json();
	expect(
		data.channelsByRootObjectType.channel_sensors.channels.map(
			(channel: { constant: { channelId: string } }) =>
				channel.constant.channelId,
		),
	).toEqual(["temperature"]);
});

test("object channel metadata keeps request order and skips empty values", async () => {
	const rootObjects = [
		{ objectTypeRid: typeRid, objectPrimaryKey: key("s2") },
		{ objectTypeRid: typeRid, objectPrimaryKey: key("nope") },
		{ objectTypeRid: typeRid, objectPrimaryKey: key("s1") },
	];
	const response = await call("POST", "/metadata/v1/channels", [], {
		rootObjects,
	});
	const { objectChannelMetadata } = await response.json();
	expect(objectChannelMetadata.map((entry: any) => entry.rootObject)).toEqual(
		rootObjects,
	);
	expect(
		objectChannelMetadata.map((entry: any) =>
			entry.channels.map((channel: any) => channel.channelId),
		),
	).toEqual([["pressure"], [], ["temperature", "pressure"]]);
});

test("metadata POST rejects a body without rootObjects", async () => {
	const response = await call("POST", "/metadata/v1/channels", [], {});
	expect(response.status).toBe(400);
});

test("object resolution returns constant numeric channels", async () => {
	for (const path of ["/resolution/v1/objects", "/resolution/v2/objects"]) {
		const response = await call("POST", path, [], {
			channelIds: ["temperature", "label", "unknown"],
			rootObjectIds: [objectId("s1"), objectId("s2"), objectId("zzz")],
		});
		const { resolutions } = await response.json();
		expect(resolutions).toEqual({
			[objectId("s1")]: {
				temperature: {
					type: "constantNumericChannelResolution",
					constantNumericChannelResolution: { value: 20.5 },
				},
			},
			[objectId("s2")]: {},
		});
	}
});

test("object resolution follows the branch argument", async () => {
	const response = await call(
		"POST",
		"/resolution/v2/objects",
		[["branch", "dev"]],
		{
			channelIds: ["temperature"],
			rootObjectIds: [objectId("s1"), objectId("s2")],
		},
	);
	const { resolutions } = await response.json();
	expect(
		resolutions[objectId("s1")].temperature.constantNumericChannelResolution
			.value,
	).toBe(30.5);
	expect(resolutions[objectId("s2")]).toBeUndefined();
});

test("object resolution rejects malformed bodies", async () => {
	const response = await call("POST", "/resolution/v2/objects", [], {});
	expect(response.status).toBe(400);
});

test("object set resolution resolves a definition", async () => {
	for (const path of [
		"/resolution/v1/object-set",
		"/resolution/v2/object-set-v2",
	]) {
		const response = await call("POST", path, [], {
			channelIds: ["pressure"],
			objectSet: { type: "base", base: { objectTypeId: "channel_sensors" } },
		});
		const { resolutions } = await response.json();
		expect(Object.keys(resolutions).sort()).toEqual([
			objectId("s1"),
			objectId("s2"),
		]);
		expect(
			resolutions[objectId("s2")].pressure.constantNumericChannelResolution
				.value,
		).toBe(99);
	}
});

test("series resolution has no series objects to link", async () => {
	for (const path of [
		"/resolution/v1/root-objects-from-series",
		"/resolution/v2/root-objects-from-series",
	]) {
		const response = await call("POST", path, [], {});
		expect(await response.json()).toEqual({ seriesToRootObjects: {} });
	}
	const locator = { objectTypeRid: typeRid, objectPrimaryKey: key("s1") };
	const response = await call(
		"POST",
		"/resolution/v3/root-objects-from-series",
		[],
		{ seriesObjects: [locator] },
	);
	expect(await response.json()).toEqual({
		seriesToRootObjects: [
			{
				seriesObjectLocator: locator,
				rootObjectResolutions: {
					type: "rootObjectResolution",
					rootObjectResolution: [],
				},
			},
		],
	});
});

test("unknown owningRid returns 404", async () => {
	const response = await call("GET", "/metadata/v1/root-objects", [
		["owningRid", "ri.missing.main.thing.1"],
	]);
	expect(response.status).toBe(404);
});
