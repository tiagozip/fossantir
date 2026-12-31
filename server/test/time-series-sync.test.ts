import { expect, test } from "bun:test";
import { migrate } from "../db";
import { branches, resources, schemas } from "../lib/store";
import { getPoints } from "../lib/ts-points";
import { execute, liveViewWrites } from "../query/executor";
import { scan } from "../query/plan";
import dataProxy from "../services/foundry-data-proxy";
import stats from "../services/foundry-stats";
import catalog from "../services/foundry-stream-catalog";
import proxy from "../services/foundry-stream-proxy";
import { computedStats } from "../services/foundry-stats";
import sync from "../services/time-series-sync";

await migrate();

const call = async (
	service: typeof catalog,
	method: string,
	path: string,
	data?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const syncs = "/time-series-catalog/api/v3/syncs";

const streamDataset = async () => {
	const rid = `ri.foundry.main.dataset.tss-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({
		rid,
		name: rid,
		type: "dataset",
		parent: "ri.compass.main.folder.datasets",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	} as (typeof resources)[number]);
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: now,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [
			{ name: "sensor", type: "STRING", nullable: false },
			{ name: "at", type: "TIMESTAMP", nullable: false },
			{ name: "reading", type: "DOUBLE", nullable: true },
		],
	});
	const created = (await (
		await call(catalog, "POST", "/stream-catalog/api/catalog/streams3", {
			datasetRid: rid,
		})
	).json()) as { viewRid: string };
	const push = (records: unknown[]) =>
		call(
			proxy,
			"POST",
			`/stream-proxy/api/streams/${rid}/views/${created.viewRid}/publish`,
			records,
		);
	return { rid, push };
};

test("pushed stream records show up as a live dataset view", async () => {
	const { rid, push } = await streamDataset();
	const ack = await push([
		{ sensor: "a", at: "2026-01-01T00:00:00Z", reading: 1.5 },
		{ sensor: "b", at: "2026-01-01T00:00:01Z", reading: "2" },
	]);
	expect(ack.status).toBe(200);
	const result = await execute(scan(rid));
	expect(result.columns.map((c) => c.name)).toEqual(["sensor", "at", "reading"]);
	expect(result.rows.map((row) => [row[0], Number(row[2])])).toEqual([
		["a", 1.5],
		["b", 2],
	]);
	const writes = liveViewWrites.count;
	expect((await execute(scan(rid))).rows.length).toBe(2);
	expect((await execute(scan(rid))).rows.length).toBe(2);
	expect(liveViewWrites.count).toBe(writes);
	await push([{ sensor: "a", at: "2026-01-01T00:00:02Z", reading: 3 }]);
	expect((await execute(scan(rid))).rows.length).toBe(3);
	expect(liveViewWrites.count).toBe(writes + 1);
	const stats = await computedStats(rid, "master");
	expect(stats.rowCount).toBe(3);
	expect(stats.sizeInBytes).toBeGreaterThan(0);
	expect(liveViewWrites.count).toBe(writes + 1);
	const csv = await call(
		dataProxy,
		"GET",
		`/foundry-data-proxy/api/dataproxy/datasets/${rid}/branches/master/csv`,
	);
	expect((await csv.text()).trim().split("\n")).toEqual([
		"sensor,at,reading",
		"a,2026-01-01 00:00:00,1.5",
		"b,2026-01-01 00:00:01,2",
		"a,2026-01-01 00:00:02,3",
	]);
});

test("dataset stats of a stream count the live records", async () => {
	const { rid, push } = await streamDataset();
	await push([
		{ sensor: "a", at: "2026-01-01T00:00:00Z", reading: 1 },
		{ sensor: "b", at: "2026-01-01T00:00:01Z", reading: 2 },
	]);
	const path = `/foundry-stats/api/stats/datasets/${rid}/branches/master`;
	const read = async () => {
		await call(stats, "POST", path);
		await new Promise((resolve) => setTimeout(resolve, 20));
		return (await (await call(stats, "GET", path)).json()) as {
			status: string;
			result: {
				succeededDatasetResult: {
					stats: {
						rowCount: { exactValue: { value: number } };
						sizeInBytes: { exactValue: { value: number } };
						columns: Record<string, unknown>;
					};
				};
			};
		};
	};
	const first = await read();
	expect(first.status).toBe("SUCCEEDED");
	const body = first.result.succeededDatasetResult.stats;
	expect(body.rowCount.exactValue.value).toBe(2);
	expect(body.sizeInBytes.exactValue.value).toBeGreaterThan(0);
	expect(Object.keys(body.columns)).toContain("sensor");
	await push([{ sensor: "c", at: "2026-01-01T00:00:02Z", reading: 3 }]);
	const second = await read();
	expect(
		second.result.succeededDatasetResult.stats.rowCount.exactValue.value,
	).toBe(3);
});

test("a streaming sync writes pushed records into the point store", async () => {
	const { rid, push } = await streamDataset();
	const series = `tss-${crypto.randomUUID()}`;
	await push([{ sensor: series, at: "2026-02-01T00:00:00Z", reading: 10 }]);

	const created = (await (
		await call(sync, "POST", `${syncs}/create`, {
			parent: "ri.compass.main.folder.datasets",
			name: "sensor sync",
		})
	).json()) as { syncId: string; version: number };
	expect(created.version).toBe(1);

	const creationInfo = (await (
		await call(sync, "POST", `${syncs}/get-sync-creation-info`, {
			datasetRid: rid,
			branch: "master",
			syncType: "ON_DEMAND_STREAMING",
		})
	).json()) as { canSyncBeCreated: boolean; datasetFormat: string };
	expect(creationInfo).toEqual({ canSyncBeCreated: true, datasetFormat: "STREAM" });

	const update = {
		type: "streaming",
		streaming: {
			previousVersion: 1,
			updateInputs: {
				type: "replace",
				replace: {
					type: "onDemand",
					onDemand: [
						{
							id: rid,
							seriesIdColumn: "sensor",
							valueColumn: "reading",
							timeColumn: { type: "timeType", timeType: { name: "at" } },
						},
					],
				},
			},
			updateFlinkProfiles: { type: "add", add: ["ri.profile.small"] },
			skipWritingPerSeriesInfo: { type: "replace", replace: true },
		},
	};
	const updated = await call(sync, "POST", `${syncs}/${created.syncId}/update`, update);
	expect(await updated.json()).toEqual({ version: 2 });
	const stale = await call(sync, "POST", `${syncs}/${created.syncId}/update`, update);
	expect(stale.status).toBe(409);

	const info = (await (
		await call(sync, "GET", `${syncs}/info/${created.syncId}`)
	).json()) as {
		sync: { id: string; version: number; configuration: { type: string; streaming: { inputs: { type: string; onDemand: { id: string }[] } } } };
		allowedTransformProfiles: { type: string; flink: string[] };
	};
	expect(info.sync.version).toBe(2);
	expect(info.sync.configuration.type).toBe("streaming");
	expect(info.sync.configuration.streaming.inputs.onDemand[0].id).toBe(rid);
	expect(info.allowedTransformProfiles).toEqual({ type: "flink", flink: ["ri.profile.small"] });

	const none = await call(sync, "GET", `${syncs}/${created.syncId}/runs/latest`);
	expect(await none.json()).toBeNull();

	const run = (await (
		await call(sync, "POST", `${syncs}/${created.syncId}/runs/create`, {})
	).json()) as { id: string; status: { type: string }; viewInfo: Record<string, { type: string; pointsWritten: number }>; syncV2: { syncId: string } };
	expect(run.status.type).toBe("succeeded");
	expect(run.syncV2.syncId).toBe(created.syncId);
	expect(run.viewInfo[rid]).toEqual({ type: "streaming", pointsWritten: 1 });
	const fetched = await call(sync, "GET", `${syncs}/${created.syncId}/runs/${run.id}`);
	expect(((await fetched.json()) as { id: string }).id).toBe(run.id);

	const infoAfter = (await (
		await call(sync, "GET", `${syncs}/info/${created.syncId}`)
	).json()) as { valueColumnTypes: Record<string, string> };
	expect(infoAfter.valueColumnTypes).toEqual({ [rid]: "DOUBLE" });

	const skip = await call(
		sync,
		"GET",
		`${syncs}/skipWritePerSeriesInfo/ri.compass.main.folder.datasets?syncId=${encodeURIComponent(created.syncId)}`,
	);
	expect(await skip.json()).toEqual({ value: true, reason: "SYNC_CONFIGURATION" });
	const projectSkip = await call(sync, "GET", `${syncs}/skipWritePerSeriesInfo/ri.compass.main.folder.datasets`);
	expect(await projectSkip.json()).toEqual({ value: false });

	const checkpoint = await call(
		sync,
		"PUT",
		`${syncs}/${created.syncId}/runs/${run.id}/checkpoints/${rid}`,
		{ offsets: { "0": 1 } },
	);
	expect(checkpoint.status).toBe(204);
	const withCheckpoint = (await (
		await call(sync, "GET", `${syncs}/${created.syncId}/runs/${run.id}`)
	).json()) as { checkpoints: Record<string, unknown> };
	expect(withCheckpoint.checkpoints).toEqual({ [rid]: { offsets: { "0": 1 } } });
	const badInput = await call(sync, "PUT", `${syncs}/${created.syncId}/runs/${run.id}/checkpoints/ri.other`, {});
	expect(badInput.status).toBe(400);
	const badRun = await call(sync, "PUT", `${syncs}/${created.syncId}/runs/missing/checkpoints/${rid}`, {});
	expect(badRun.status).toBe(404);

	const migrated = await call(sync, "PUT", `${syncs}/${created.syncId}/migrate-streaming-sync`, {});
	expect(migrated.status).toBe(204);
	const latest = (await (
		await call(sync, "GET", `${syncs}/${created.syncId}/latest`)
	).json()) as { version: number };
	expect(latest.version).toBe(3);

	await push([
		{ sensor: series, at: "2026-02-01T00:00:01Z", reading: 11 },
		{ sensor: series, at: "2026-02-01T00:00:02Z", reading: 12 },
	]);
	const start = Date.parse("2026-02-01T00:00:00Z");
	let points: Awaited<ReturnType<typeof getPoints>> = [];
	for (let i = 0; i < 50 && points.length < 3; i++) {
		points = await getPoints(series, start, start + 10_000);
		if (points.length < 3) await Bun.sleep(20);
	}
	expect(points).toEqual([
		{ t: start, v: 10 },
		{ t: start + 1000, v: 11 },
		{ t: start + 2000, v: 12 },
	]);
});

test("unknown syncs answer conjure not found", async () => {
	const response = await call(sync, "GET", `${syncs}/info/missing`);
	expect(response.status).toBe(404);
	expect(((await response.json()) as { errorName: string }).errorName).toBe(
		"TimeSeriesCatalog:SyncNotFound",
	);
});
