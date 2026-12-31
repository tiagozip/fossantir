import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerVirtualDataset } from "../lib/sources";
import { type Connection, connections } from "../lib/store";
import type { Ctx, Service } from "../router";
import channelService from "../services/channel-service";
import gateway from "../services/graphql-gateway";
import mcp from "../services/mcp";
import writeback from "../services/objects-writeback";
import ontology from "../services/ontology-metadata";
import phonograph2 from "../services/phonograph2";
import phonograph from "../services/phonograph2-objects";

const dir = mkdtempSync(join(tmpdir(), "fossantir-virtual-objects-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const suffix = crypto.randomUUID().slice(0, 6);
const folder = "ri.compass.main.folder.root";
const rows = 12_000;
const machines = `vd_machines_${suffix}`;
const sensors = `vd_sensors_${suffix}`;
const objectId = (type: string, pk: string) =>
	`ri.phonograph2-objects.main.object.${type}.${pk}`;
const typeRid = (id: string) => `ri.ontology.main.object-type.${id}`;

const call = async (
	service: Service,
	method: string,
	path: string,
	payload?: unknown,
	query: [string, string][] = [],
) => {
	const url = new URL(`http://localhost${path}`);
	for (const [key, value] of query) url.searchParams.append(key, value);
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	} satisfies Ctx);
	if (!response) throw new Error(`no response for ${method} ${path}`);
	return response;
};

const jsonOf = async (response: Response) => response.json();

const setup = (async () => {
	const path = join(dir, "plant.db");
	const db = new Database(path);
	db.run(
		"create table machines (machine_id text primary key, label text, rated_kw integer)",
	);
	db.run(
		"create table sensors (sensor_pk text primary key, machine_ref text, sensor text)",
	);
	const insert = db.prepare("insert into machines values (?, ?, ?)");
	db.transaction(() => {
		for (let i = 0; i < rows; i++)
			insert.run(`m${String(i).padStart(5, "0")}`, `machine ${i}`, i);
	})();
	db.run(
		"insert into sensors values ('s1', 'm11500', 'rpm'), ('s2', 'm11500', 'temp'), ('s3', 'm00001', 'rpm')",
	);
	db.close();
	const connection: Connection = {
		rid: `ri.magritte..source.plant-${suffix}`,
		name: `plant-${suffix}`,
		type: "sqlite",
		config: { path },
		secretRef: null,
	};
	connections.push(connection);
	for (const [name, table] of [
		[machines, "main.machines"],
		[sensors, "main.sensors"],
	])
		await registerVirtualDataset({
			connection,
			table,
			datasetRid: `ri.foundry.main.dataset.${name}`,
			name,
			parent: folder,
		});
	const classes = (name: string) => [{ kind: "timeseries", name }];
	const modified = await call(
		ontology,
		"POST",
		"/ontology-metadata/api/ontology/v2/modify",
		{
			objectTypes: {
				[sensors]: {
					type: "update",
					update: {
						objectType: {
							id: sensors,
							propertyTypes: {
								sensor_pk: {
									id: "sensor_pk",
									typeClasses: classes("timeseries_id"),
								},
								machine_ref: {
									id: "machine_ref",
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
				[`${sensors}_machine`]: {
					type: "create",
					create: {
						linkType: {
							linkTypeId: `${sensors}_machine`,
							definition: {
								type: "oneToMany",
								oneToMany: {
									cardinalityHint: "ONE_TO_MANY",
									oneSidePrimaryKeyToManySidePropertyMapping: {
										machine_id: "machine_ref",
									},
									objectTypeIdOneSide: machines,
									objectTypeIdManySide: sensors,
									manyToOneLinkMetadata: {
										apiName: "machine",
										typeClasses: [{ kind: "hierarchy", name: "parent" }],
									},
									oneToManyLinkMetadata: { apiName: "sensors" },
								},
							},
						},
					},
				},
			},
		},
	);
	expect(modified.status).toBe(200);
})();

test("channel service resolves constants and series on virtual datasets past 10,000 rows", async () => {
	await setup;
	const roots = await jsonOf(
		await call(channelService, "GET", "/channel-service/api/metadata/v1/root-objects"),
	);
	expect(roots.rootObjectTypeIds).toContain(machines);

	const listed = await jsonOf(
		await call(
			channelService,
			"GET",
			"/channel-service/api/metadata/v1/channels",
			undefined,
			[["rootObjectTypeIds", machines]],
		),
	);
	expect(listed.channelsByRootObjectType[machines].channels).toEqual([
		{ type: "constant", constant: { channelId: "rated_kw", dataType: "double" } },
		{ type: "series", series: { channelId: "rpm", isEnum: false } },
		{ type: "series", series: { channelId: "temp", isEnum: false } },
	]);

	const metadata = await jsonOf(
		await call(channelService, "POST", "/channel-service/api/metadata/v1/channels", {
			rootObjects: [
				{
					objectTypeRid: typeRid(machines),
					objectPrimaryKey: {
						[`ri.ontology.main.property.${machines}.machine_id`]: {
							type: "string",
							string: "m11500",
						},
					},
				},
			],
		}),
	);
	expect(
		metadata.objectChannelMetadata[0].channels.map(
			(entry: { channelId: string }) => entry.channelId,
		),
	).toEqual(["rated_kw", "rpm", "temp"]);

	const resolved = await jsonOf(
		await call(channelService, "POST", "/channel-service/api/resolution/v2/objects", {
			channelIds: ["rated_kw", "rpm"],
			rootObjectIds: [objectId(machines, "m11999"), objectId(machines, "m11500")],
		}),
	);
	expect(resolved.resolutions[objectId(machines, "m11999")]).toEqual({
		rated_kw: {
			type: "constantNumericChannelResolution",
			constantNumericChannelResolution: { value: 11999 },
		},
	});
	expect(
		resolved.resolutions[objectId(machines, "m11500")].rpm
			.seriesChannelResolutionV2.resolutionInformation
			.legacySeriesChannelResolution.seriesObjectRid,
	).toBe(objectId(sensors, "s1"));

	const series = await jsonOf(
		await call(
			channelService,
			"POST",
			"/channel-service/api/resolution/v3/root-objects-from-series",
			{
				seriesObjects: [
					{
						objectTypeRid: sensors,
						objectPrimaryKey: {
							sensor_pk: { type: "string", string: "s2" },
						},
					},
				],
			},
		),
	);
	expect(
		series.seriesToRootObjects[0].rootObjectResolutions.rootObjectResolution,
	).toEqual([
		{
			channel: "temp",
			rootObjectId: {
				objectTypeRid: typeRid(machines),
				objectPrimaryKey: {
					[`ri.ontology.main.property.${machines}.machine_id`]: {
						type: "string",
						string: "m11500",
					},
				},
			},
		},
	]);
});

test("object lists, search and counts page through every virtual row", async () => {
	await setup;
	const page = await jsonOf(
		await call(
			phonograph,
			"POST",
			`/phonograph2/api/objects/types/${machines}/objects`,
			{ pageSize: 5, pageToken: "11995" },
		),
	);
	expect(page.totalObjects).toBe(rows);
	expect(page.nextPageToken).toBeNull();
	expect(
		page.objects.map(
			(object: { properties: { machine_id: { string: string } } }) =>
				object.properties.machine_id.string,
		),
	).toEqual(["m11995", "m11996", "m11997", "m11998", "m11999"]);

	const found = await jsonOf(
		await call(phonograph, "POST", "/phonograph2/api/objects/search", {
			objectTypeIds: [machines],
			query: "machine 1199",
			pageSize: 100,
		}),
	);
	expect(found.totalObjects).toBe(11);
	expect(found.objects.at(-1).properties.label.string).toBe("machine 11999");

	const scroll = await jsonOf(
		await call(phonograph2, "POST", "/phonograph2/api/scroll", {
			objectTypeId: machines,
			pageSize: 2,
			pageToken: "11998",
		}),
	);
	expect(scroll.totalObjects).toBe(rows);
	expect(scroll.objects.length).toBe(2);

	const usage = await jsonOf(
		await call(
			phonograph2,
			"POST",
			"/phonograph2/api/objects/registry/bulk/objectTypes/usageMetadata",
			[machines],
		),
	);
	expect(usage[machines].objectCount).toBe(rows);
});

test("graphql object lookups by primary key and object pages reach past 10,000 rows", async () => {
	await setup;
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: {
				lookup:
					'query Lookup($rid: RID!) { objectType(rid: $rid) { object(primaryKey: { string: "m11998" }) { rid title } } }',
				list: "query List($rid: RID!) { objectType(rid: $rid) { objects(pageSize: 3, pageToken: \"8\", filter: { title: \"machine 1199\" }) { totalNumberOfResults nextPageToken values { title } } } }",
			},
			requests: [
				{ hash: "lookup", variables: { rid: typeRid(machines) } },
				{ hash: "list", variables: { rid: typeRid(machines) } },
			],
		}),
	});
	const results = ((await response?.text()) ?? "")
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
	expect(results[0].data.objectType.object.title).toBe("machine 11998");
	const list = results[1].data.objectType.objects;
	expect(list.totalNumberOfResults).toBe(11);
	expect(list.nextPageToken).toBeNull();
	expect(list.values.map((value: { title: string }) => value.title)).toEqual([
		"machine 11997",
		"machine 11998",
		"machine 11999",
	]);
});

const bulk = async (operations: Record<string, string>, requests: unknown[]) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({ operations, requests }),
	});
	return ((await response?.text()) ?? "")
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
};

test("mcp query_sql reads every row of a virtual dataset on its connection", async () => {
	await setup;
	const sql = async (query: string) => {
		const payload = {
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name: "query_sql", arguments: { query } },
		};
		const url = new URL("http://localhost/fossantir/mcp");
		const response = await mcp.handle({
			url,
			path: url.pathname,
			method: "POST",
			req: new Request(url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(payload),
			}),
			body: async () => payload,
		});
		const data = await (response as Response).json();
		return JSON.parse(data.result.content[0].text);
	};
	expect((await sql(`select count(*) as n from ${machines}`)).rows).toEqual([
		[rows],
	]);
	const last = await sql(
		`select label from ${machines} where machine_id = 'm11999'`,
	);
	expect(last.rows).toEqual([["machine 11999"]]);
	const capped = await sql(`select machine_id from ${machines}`);
	expect(capped.rowCount).toBe(1000);
	expect(capped.truncated).toBe(true);
});

test("objects-writeback refuses virtual rows past 10,000 without a cache read", async () => {
	await setup;
	const response = await call(writeback, "POST", "/actions/api/actionsV2", {
		actionTypeRid: `ri.actions.main.action-type.modify-${machines}`,
		parameters: { objectRid: objectId(machines, "m11999"), label: "x" },
	});
	expect(response.status).toBe(400);
	expect(JSON.stringify(await jsonOf(response))).toContain("virtual");
});

test("graphql rid lookups outside the request variables load from the connection", async () => {
	await setup;
	const rid = objectId(machines, "m11999");
	const [viewed] = await bulk(
		{ view: "query View($rid: RID!) { object(rid: $rid) { rid title } }" },
		[{ hash: "view", variables: { rid } }],
	);
	expect(viewed.data.object.title).toBe("machine 11999");
	const [recent] = await bulk(
		{
			recents:
				"query UserRecentsQuery { recents(filter: { types: [OBJECT] }) { recent { ... on Object { rid title } } } }",
		},
		[{ hash: "recents", name: "UserRecentsQuery", variables: {} }],
	);
	const titles = recent.data.recents.map(
		(entry: { recent: { title: string } }) => entry.recent.title,
	);
	expect(titles).toContain("machine 11999");
});
