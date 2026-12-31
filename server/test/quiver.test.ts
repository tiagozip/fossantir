import { expect, test } from "bun:test";
import { datasetCode } from "../lib/dataset-code";
import { join } from "node:path";
import { kvGet } from "../db";
import { registerExtraSeed } from "../lib/seed-extra";
import type { Service } from "../router";
import objects from "../services/object-set-service";
import { writebackDatasets } from "../services/objects-writeback";

import quiver, { quiverResource } from "../services/quiver";
registerExtraSeed();


const call = async (
	service: Service,
	path: string,
	payload?: unknown,
	method = "POST",
) => {
	const url = new URL(`http://localhost:5580${path}`);
	const req = new Request(url, { method });
	const response = await service.handle({
		req,
		url,
		path: path.split("?")[0],
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("analysis saves preserve revisions, names, and configuration on disk", async () => {
	const first = JSON.stringify({
		workspace: { isSaved: true },
		charts: { status: { property: "status" } },
	});
	const created = await (
		await call(quiver, "/quiver/api/analysis/v1/create", { value: first })
	).json();
	expect(created.rid).toStartWith("ri.quiver.main.analysis.");
	expect(created.stateId).toBeString();
	expect(
		(
			await call(quiverResource, `/compass/api/resources/${created.rid}/name`, {
				name: "Orders",
			})
		).status,
	).toBe(204);
	const second = JSON.stringify({
		workspace: { isSaved: true },
		charts: {
			status: { property: "status" },
			daily: { property: "ordered_at" },
		},
	});
	const draft = await (
		await call(quiver, "/quiver/api/state/v1", {
			analysisRid: created.rid,
			prevKey: created.stateId,
			value: second,
		})
	).json();
	const beforeSave = await (
		await call(
			quiver,
			`/quiver/api/analysis/v1/getTranslatedAnalysis/${created.rid}`,
			{},
		)
	).json();
	expect(beforeSave.stateValue.value).toBe(first);
	const translatedDraft = await (
		await call(quiver, `/quiver/api/state/v1/saveTranslatedState/${draft.id}`, {
			stateValue: {
				value: JSON.stringify({
					workspace: { isSaved: false },
					charts: { scratch: { property: "quantity" } },
				}),
			},
		})
	).json();
	expect(translatedDraft.stateValue.prevKey).toBe(draft.id);
	const readTranslatedDraft = await (
		await call(
			quiver,
			`/quiver/api/state/v1/getTranslatedState/${translatedDraft.stateValue.id}`,
			{ constraints: [] },
		)
	).json();
	expect(readTranslatedDraft.stateValue.value).toBe(
		translatedDraft.stateValue.value,
	);
	const saved = await (
		await call(quiver, `/quiver/api/analysis/v1/update/${created.rid}`, {
			value: second,
			prevStateId: draft.id,
		})
	).json();
	const reopened = await (
		await call(
			quiver,
			`/quiver/api/analysis/v1/getTranslatedAnalysis/${created.rid}`,
			{},
		)
	).json();
	expect(reopened.stateValue.id).toBe(saved.stateId);
	expect(reopened.stateValue.value).toBe(second);
	const old = await (
		await call(
			quiver,
			`/quiver/api/state/v1/${created.stateId}`,
			undefined,
			"GET",
		)
	).json();
	expect(old.value).toBe(first);
	const history = await (
		await call(
			quiver,
			`/quiver/api/analysis/v1/analysisHistory/${created.rid}`,
			{ version: 1, size: 1 },
		)
	).json();
	expect(
		history.history.map((entry: { stateKey: string }) => entry.stateKey),
	).toEqual([created.stateId]);
	const session = await (
		await call(quiver, `/quiver/api/analysis/v1/session/${created.rid}`, {})
	).json();
	expect(session).toHaveLength(1);
	expect(session[0].user.username).toBe("admin");
	const configuration = {
		entity: {
			rootEntityId: "settings",
			serializedMap: { settings: { id: "settings" } },
		},
	};
	await call(
		quiver,
		"/quiver/api/user-configuration-service/v1/setUserConfiguration",
		{ configType: "USER_PREFERENCES", configuration },
	);
	const preferences = await (
		await call(
			quiver,
			"/quiver/api/user-configuration-service/v1/getUserConfiguration",
			{ configType: "USER_PREFERENCES" },
		)
	).json();
	expect(preferences.userSettings).toEqual(configuration);
	const disk = (await kvGet("quiver", "data")) as Record<string, any>;
	expect(disk.analyses[created.rid].resource.name).toBe("Orders");
	expect(disk.states[saved.stateId].value).toBe(second);
	expect(
		(
			await call(quiver, "/quiver/api/analysis/v1/create", {
				value: "bad json",
			})
		).status,
	).toBe(400);
	expect(
		(
			await call(quiver, "/quiver/api/analysis/v1/update/missing", {
				value: first,
			})
		).status,
	).toBe(404);
});

test("orders aggregate into daily UTC buckets and status counts", async () => {
	const aggregate = await (
		await call(
			objects,
			"/object-set-service/api/aggregate",
			{
				objectSet: { type: "base", base: { objectTypeId: "orders" } },
				aggregation: {
					metrics: { count: { type: "count", count: {} } },
					subAggregations: Object.fromEntries(
						[
							[
								"daily",
								{
									propertyId: "ordered_at",
									bucketing: {
										type: "date",
										date: {
											interval: { unit: "DAY", value: 1 },
											timezone: { type: "id", id: "UTC" },
										},
									},
								},
							],
							[
								"status",
								{
									propertyId: "status",
									bucketing: { type: "exactValue", exactValue: {} },
								},
							],
						].map(([key, propertyValue]) => [
							key,
							{
								type: "metrics",
								metrics: {
									dimension: { type: "propertyValue", propertyValue },
									metrics: { count: { type: "count", count: {} } },
								},
							},
						]),
					),
				},
			},
			"PUT",
		)
	).json();
	const daily = aggregate.result.subAggregations.daily.buckets;
	expect(
		daily.find(
			(bucket: { key: string }) =>
				Number(bucket.key) === Date.parse("2026-10-02T00:00:00Z"),
		).metrics.count,
	).toBe(2);
	expect(
		daily.find(
			(bucket: { key: string }) =>
				Number(bucket.key) === Date.parse("2026-10-07T00:00:00Z"),
		).metrics.count,
	).toBe(2);
	expect(
		daily.every(
			(bucket: { key: string }) => Number(bucket.key) % 86400000 === 0,
		),
	).toBe(true);
	expect(
		daily.reduce(
			(sum: number, bucket: { metrics: { count: number } }) =>
				sum + bucket.metrics.count,
			0,
		),
	).toBe(24);
	expect(
		Object.fromEntries(
			aggregate.result.subAggregations.status.buckets.map(
				(bucket: { key: string; metrics: { count: number } }) => [
					bucket.key,
					bucket.metrics.count,
				],
			),
		),
	).toEqual({
		delivered: 15,
		shipped: 3,
		returned: 1,
		cancelled: 2,
		placed: 3,
	});
});

test("date buckets follow the requested time zone", async () => {
	const bucketsFor = async (unit: string, timeZone: unknown, value = 1) => {
		const aggregate = await (
			await call(
				objects,
				"/object-set-service/api/aggregate",
				{
					objectSet: { type: "base", base: { objectTypeId: "orders" } },
					aggregation: {
						metrics: { count: { type: "count", count: {} } },
						subAggregations: {
							daily: {
								type: "metrics",
								metrics: {
									dimension: {
										type: "propertyValue",
										propertyValue: {
											propertyId: "ordered_at",
											bucketing: {
												type: "date",
												date: { interval: { unit, value }, timeZone },
											},
										},
									},
									metrics: { count: { type: "count", count: {} } },
								},
							},
						},
					},
				},
				"PUT",
			)
		).json();
		return aggregate.result.subAggregations.daily.buckets as {
			key: string;
			metrics: { count: number };
		}[];
	};
	const utc = await bucketsFor("DAY", { type: "utc", utc: {} });
	const tokyo = await bucketsFor("DAY", {
		type: "timeZoneId",
		timeZoneId: "Asia/Tokyo",
	});
	const total = (buckets: { metrics: { count: number } }[]) =>
		buckets.reduce((sum, bucket) => sum + bucket.metrics.count, 0);
	expect(total(utc)).toBe(24);
	expect(total(tokyo)).toBe(24);
	expect(utc.every((bucket) => Number(bucket.key) % 86400000 === 0)).toBe(true);
	expect(
		tokyo.every(
			(bucket) => (Number(bucket.key) + 9 * 3600000) % 86400000 === 0,
		),
	).toBe(true);
	const month = await bucketsFor("MONTH", {
		type: "timeZoneId",
		timeZoneId: "Asia/Tokyo",
	});
	expect(
		month.every(
			(bucket) => new Date(Number(bucket.key) + 9 * 3600000).getUTCDate() === 1,
		),
	).toBe(true);
	expect(total(month)).toBe(24);
	const tokyoZone = { type: "timeZoneId", timeZoneId: "Asia/Tokyo" };
	const twoDays = await bucketsFor("DAY", tokyoZone, 2);
	expect(total(twoDays)).toBe(24);
	expect(
		twoDays.every(
			(bucket) => (Number(bucket.key) + 9 * 3600000) % (2 * 86400000) === 0,
		),
	).toBe(true);
	expect(twoDays.length).toBeLessThan(
		(await bucketsFor("DAY", tokyoZone)).length,
	);
	const quarters = await bucketsFor("MONTH", tokyoZone, 3);
	expect(total(quarters)).toBe(24);
	expect(
		quarters.every((bucket) => {
			const civil = new Date(Number(bucket.key) + 9 * 3600000);
			return civil.getUTCDate() === 1 && civil.getUTCMonth() % 3 === 0;
		}),
	).toBe(true);
	const local = await bucketsFor("DAY", { type: "local", local: {} });
	const resolved = await bucketsFor("DAY", {
		type: "timeZoneId",
		timeZoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
	});
	expect(local).toEqual(resolved);
});

test("object titles come from the title property and never null properties", async () => {
	const page = await (
		await call(
			objects,
			"/object-set-service/api/objectSets/objects/top/initial",
			{
				objectSet: { type: "base", base: { objectTypeId: "customers" } },
				pageSize: 2,
			},
			"PUT",
		)
	).json();
	expect(page.results.length).toBe(2);
	for (const object of page.results) {
		expect(object.title).not.toBe(
			Object.values(
				object.primaryKey as Record<
					string,
					{ string?: string; integer?: number }
				>,
			)[0]?.string,
		);
		expect(
			Object.values(object.properties as Record<string, { type: string }>).some(
				(value) => value.type === "null",
			),
		).toBe(false);
	}
});

test("writeback batch lookup omits unknown datasets and rejects malformed lists", async () => {
	const path = "/objects-writeback/api/writeback/batchGet";
	expect(
		await (
			await call(writebackDatasets, path, { writebackDatasetRids: ["missing"] })
		).json(),
	).toEqual({ writebackDatasets: {} });
	expect(
		(await call(writebackDatasets, path, { writebackDatasetRids: "missing" }))
			.status,
	).toBe(400);
	const seededRid = "ri.foundry.main.dataset.customers";
	const batch = await (
		await call(writebackDatasets, path, {
			writebackDatasetRids: [seededRid, "missing"],
		})
	).json();
	expect(Object.keys(batch.writebackDatasets)).toEqual([seededRid]);
	expect(batch.writebackDatasets[seededRid].objectType).toBe(
		"ri.ontology.main.object-type.customers",
	);
	expect(batch.writebackDatasets[seededRid].outputMode).toBe("DATASET");
	expect(
		batch.writebackDatasets[seededRid].spec.schemaConfiguration.columnNameType,
	).toBe("DATASOURCE_COLUMN_NAME");
});

test("writeback dataset lifecycle covers create, build, status, columnNames, update, and delete", async () => {
	const permissions = await (
		await call(
			writebackDatasets,
			"/objects-writeback/api/writeback/getExportPermissionsForObjectType/ri.ontology.main.object-type.orders",
			{},
		)
	).json();
	expect(
		permissions.permittedOutputModes["ri.ontology.main.datasource.orders"],
	).toEqual(["DATASET", "RESTRICTED_VIEW", "STREAM"]);

	const created = await (
		await call(writebackDatasets, "/objects-writeback/api/writeback/datasets", {
			objectType: "ri.ontology.main.object-type.orders",
			filter: {
				datasourceFilter: {
					type: "or",
					or: [
						{ type: "isOnlyDatasource", isOnlyDatasource: {} },
						{
							type: "hasRid",
							hasRid: "ri.ontology.main.datasource.orders",
						},
					],
				},
				propertyFilter: { type: "and", and: [] },
			},
			outputConfiguration: {
				type: "dataset",
				dataset: {
					parentRid: "ri.compass.main.folder.proj-demo",
					name: "Orders Materialization",
				},
			},
			updatePolicy: { type: "always", always: {} },
			schemaConfiguration: {
				columnNameType: "API_NAME",
				columnNameOverrides: {},
			},
			patchesConfiguration: { lowLatencyUpdatesEnabled: false },
		})
	).json();
	expect(created.rid).toStartWith("ri.foundry.main.dataset.");
	expect(created.objectType).toBe("ri.ontology.main.object-type.orders");
	expect(created.spec.patchesConfiguration.lowLatencyUpdatesEnabled).toBe(
		false,
	);
	expect(await datasetCode(created.rid, ["master"])).toEqual({ type: "writeback", writeback: {} });

	const fetched = await (
		await call(
			writebackDatasets,
			`/objects-writeback/api/writeback/datasets/${created.rid}`,
			undefined,
			"GET",
		)
	).json();
	expect(fetched.rid).toBe(created.rid);

	const forType = await (
		await call(
			writebackDatasets,
			"/objects-writeback/api/writeback/getDatasetsForObjectType/ri.ontology.main.object-type.orders",
			{ pageSize: 500 },
		)
	).json();
	expect(
		forType.writebackDatasets.some(
			(wb: { rid: string }) => wb.rid === created.rid,
		),
	).toBe(true);
	expect(forType.nextPageToken).toBeNull();

	const batchForTypes = await (
		await call(
			writebackDatasets,
			"/objects-writeback/api/writeback/batchGetDatasetsForObjectTypes",
			{
				objectTypes: ["ri.ontology.main.object-type.orders"],
				pageSize: 500,
			},
		)
	).json();
	expect(
		batchForTypes.writebackDatasets.some(
			(wb: { rid: string }) => wb.rid === created.rid,
		),
	).toBe(true);

	const updated = await (
		await call(
			writebackDatasets,
			`/objects-writeback/api/writeback/datasets/${created.rid}`,
			{
				patchesConfiguration: { lowLatencyUpdatesEnabled: true },
				schemaConfiguration: {
					columnNameType: "DATASOURCE_COLUMN_NAME",
					columnNameOverrides: { order_id: "order_pk" },
				},
			},
			"PUT",
		)
	).json();
	expect(updated.spec.patchesConfiguration.lowLatencyUpdatesEnabled).toBe(true);
	expect(updated.spec.schemaConfiguration.columnNameType).toBe(
		"DATASOURCE_COLUMN_NAME",
	);

	const built = await (
		await call(
			writebackDatasets,
			`/objects-writeback/api/writeback/datasets/${created.rid}/build`,
			{},
		)
	).json();
	expect(built.writebackDatasetRid).toBe(created.rid);
	expect(built.transactionRid).toStartWith("ri.foundry.main.transaction.");
	expect(built.status).toEqual({ type: "upToDate", upToDate: {} });

	const statuses = await (
		await call(writebackDatasets, "/objects-writeback/api/writeback/status", {
			writebackDatasets: [created.rid, "missing-dataset"],
		})
	).json();
	expect(statuses.statuses[created.rid]).toEqual({
		type: "upToDate",
		upToDate: {},
	});
	expect(statuses.statuses["missing-dataset"]).toEqual({
		type: "notIndexed",
		notIndexed: {},
	});

	const cols = await (
		await call(
			writebackDatasets,
			`/objects-writeback/api/writeback/datasets/${created.rid}/transaction/${built.transactionRid}/columnNames`,
			undefined,
			"GET",
		)
	).json();
	expect(cols.columnNames["ri.ontology.main.property.orders.order_id"]).toBe(
		"order_pk",
	);
	expect(cols.columnNames["ri.ontology.main.property.orders.customer_id"]).toBe(
		"customer_id",
	);

	const info = await (
		await call(
			writebackDatasets,
			`/objects-writeback/api/writeback/datasets/${created.rid}/transaction/${built.transactionRid}/info`,
			undefined,
			"GET",
		)
	).json();
	expect(info.writebackDatasetRid).toBe(created.rid);
	expect(info.transactionRid).toBe(built.transactionRid);

	const deleted = await call(
		writebackDatasets,
		`/objects-writeback/api/writeback/datasets/${created.rid}`,
		undefined,
		"DELETE",
	);
	expect(deleted.status).toBe(204);
	expect(
		(
			await call(
				writebackDatasets,
				`/objects-writeback/api/writeback/datasets/${created.rid}`,
				undefined,
				"GET",
			)
		).status,
	).toBe(404);
});

test("quantity range filters return only the matching demo orders", async () => {
	const result = await (
		await call(
			objects,
			"/object-set-service/api/objectSets/objects",
			{
				objectSet: {
					type: "filtered",
					filtered: {
						objectSet: { type: "base", base: { objectTypeId: "orders" } },
						filter: {
							type: "range",
							range: { propertyId: "quantity", gte: 3, lte: 3 },
						},
					},
				},
				pageSize: 500,
			},
			"PUT",
		)
	).json();
	expect(
		result.data.map((row: { rid: string }) => row.rid.split(".").at(-1)),
	).toEqual(["3", "23"]);
});

test("published dashboard versions persist with the client artifact value", async () => {
	const analysis = await (
		await call(quiver, "/quiver/api/analysis/v1/create", {
			value: JSON.stringify({ charts: { daily: { property: "ordered_at" } } }),
		})
	).json();
	const created = await (
		await call(quiver, "/quiver/api/artifacts/v1", {
			name: "Test dashboard",
			analysisRid: analysis.rid,
			metadata: { type: "dashboardMetadataV1", dashboardMetadataV1: {} },
			parent: {
				type: "folderRid",
				folderRid: "ri.compass.main.folder.proj-demo",
			},
		})
	).json();
	const value = {
		type: "dashboardArtifactValue",
		dashboardArtifactValue: {
			value: { rootEntityId: "dashboard", serializedMap: {} },
			signature: { inputs: [], outputs: [] },
		},
	};
	const published = await (
		await call(quiver, `/quiver/api/artifacts/v1/${created.id}/publish`, {
			value,
		})
	).json();
	expect(published.version).toBe("1");
	const latest = await (
		await call(
			quiver,
			`/quiver/api/artifacts/v1/${created.id}`,
			undefined,
			"GET",
		)
	).json();
	expect(latest.artifact.value).toEqual(value);
	expect(latest.artifact.analysisRid).toBe(analysis.rid);
	const nextValue = {
		...value,
		dashboardArtifactValue: {
			...value.dashboardArtifactValue,
			value: { rootEntityId: "revised-dashboard", serializedMap: {} },
		},
	};
	const second = await (
		await call(quiver, `/quiver/api/artifacts/v1/${created.id}/publish`, {
			value: nextValue,
		})
	).json();
	expect(second.version).toBe("2");
	const original = await (
		await call(quiver, `/quiver/api/artifacts/v1/${created.id}/versions/1`, undefined, "GET")
	).json();
	expect(original.value).toEqual(value);
	const history = await (
		await call(quiver, `/quiver/api/artifacts/v1/${created.id}/history`, undefined, "GET")
	).json();
	expect(history.artifactVersions.map((artifact: { version: number }) => artifact.version)).toEqual([2, 1]);
	expect(history.artifactVersions[0].authorUserId).toBeString();
	expect(Number.isNaN(Date.parse(history.artifactVersions[0].writeTimestamp))).toBe(false);
	const limited = await (
		await call(quiver, `/quiver/api/artifacts/v1/${created.id}/history?maxNumVersions=1&maximumArtifactVersion=1`, undefined, "GET")
	).json();
	expect(limited.artifactVersions.map((artifact: { version: number }) => artifact.version)).toEqual([1]);
	const disk = (await kvGet("quiver", "data")) as Record<string, any>;
	expect(disk.artifacts.find(
		(artifact: { artifactRid: string; artifactVersion: string }) =>
			artifact.artifactRid === created.id && artifact.artifactVersion === published.version,
	)?.value).toEqual(value);
	expect(disk.artifactHeaders[created.id].resource.name).toBe("Test dashboard");
	await call(
		quiver,
		`/quiver/api/artifacts/v1/${created.id}/version/2/metadata`,
		{ analysisVersion: 2 },
		"PUT",
	);
	const script = `const { default: service } = await import(${JSON.stringify(join(import.meta.dir, "../services/quiver.ts"))}); const path = ${JSON.stringify(`/quiver/api/artifacts/v1/${created.id}`)}; const url = new URL(\`http://localhost\${path}\`); const result = await service.handle({ path, url, method: "GET", req: new Request(url), body: async () => ({}) }); console.log(await result.text());`;
	const child = Bun.spawn([process.execPath, "-e", script], {
		stdout: "pipe",
		stderr: "pipe",
		env: process.env,
	});
	const restored = JSON.parse(await new Response(child.stdout).text());
	expect(await child.exited).toBe(0);
	expect(restored.artifact.value).toEqual(nextValue);
	expect(restored.artifact.artifactVersion).toBe("2");
	expect(restored.artifact.analysisRid).toBe(analysis.rid);
	expect(restored.artifact.analysisVersion).toBe(2);
});
