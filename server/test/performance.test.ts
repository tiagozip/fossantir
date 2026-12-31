import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { Ctx } from "../router";
import { computedStats } from "../services/foundry-stats";
import fusion from "../services/fusion";
import gateway from "../services/graphql-gateway";
import jemma from "../services/jemma";
import phonograph2 from "../services/phonograph2";
import tables from "../services/tables";
import { execute } from "../query/executor";
import { col, filter, scan } from "../query/plan";
import {
	branches,
	connections,
	datasetSources,
	files,
	flush,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import aiFde from "../services/ai-fde";

const addDataset = (name: string, header: string[], rows: string[][]) => {
	const datasetRid = `ri.foundry.main.dataset.${name}`;
	if (resources.some((resource) => resource.rid === datasetRid)) return datasetRid;
	const transactionRid = `ri.foundry-catalog.main.transaction.${name}-1`;
	const createdAt = "2026-11-22T00:00:00.000Z";
	const csv = [header.join(","), ...rows.map((row) => row.join(",")), ""].join("\n");
	resources.push({
		rid: datasetRid,
		name,
		type: "dataset",
		parent: "ri.compass.main.folder.home",
		createdBy: "test",
		createdAt,
		updatedAt: createdAt,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${name}-master`,
		datasetRid,
		parentBranchId: null,
		createdAt,
	});
	transactions.push({
		rid: transactionRid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: createdAt,
		closedAt: createdAt,
	});
	files.push({
		path: "data.csv",
		datasetRid,
		transactionRid,
		sizeBytes: Buffer.byteLength(csv),
		content: csv,
	});
	schemas.push({
		datasetRid,
		branchId: "master",
		fields: header.map((field, index) => ({
			name: field,
			type: index === 0 ? "INTEGER" : "STRING",
			nullable: false,
		})),
	});
	return datasetRid;
};

const addSqliteSource = (name: string, values: (string | number)[]) => {
	const dir = mkdtempSync(join(tmpdir(), `${name}-`));
	const path = join(dir, "source.sqlite");
	const db = new Database(path);
	db.run("create table rows (id integer, label text)");
	const insert = db.prepare("insert into rows values (?, ?)");
	for (const [index, value] of values.entries()) insert.run(index, value);
	db.close();
	const datasetRid = addDataset(name, ["id", "label"], []);
	const connectionRid = `ri.connection.main.${name}`;
	connections.push({
		rid: connectionRid,
		name,
		type: "sqlite",
		config: { path },
		secretRef: null,
	});
	datasetSources.push({
		datasetRid,
		connectionRid,
		tableRef: "rows",
		query: null,
	});
	return datasetRid;
};

const request = async (service: { handle: (ctx: Ctx) => Promise<Response | undefined> }, method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const loggedQueries = async (run: () => Promise<void>) => {
	const previous = process.env.FOSSANTIR_QUERY_LOG;
	process.env.FOSSANTIR_QUERY_LOG = "1";
	const logs: string[] = [];
	const original = console.log;
	console.log = (...args: unknown[]) => logs.push(args.map(String).join(" "));
	try {
		await run();
	} finally {
		console.log = original;
		if (previous === undefined) delete process.env.FOSSANTIR_QUERY_LOG;
		else process.env.FOSSANTIR_QUERY_LOG = previous;
	}
	return logs;
};

test("first virtual dataset stats call uses one aggregate scan", async () => {
	const datasetRid = addSqliteSource(`perf_stats_${crypto.randomUUID()}`, ["a", "b", "a"]);
	const logs = await loggedQueries(async () => {
		const stats = await computedStats(datasetRid, "master");
		expect(stats.rowCount).toBe(3);
		expect(stats.columnStats.label.stringColumnStats.uniqueCount).toBe(2);
	});
	expect(logs.filter((line) => line.startsWith("[query]")).length).toBe(1);
	expect(logs[0].toLowerCase()).toContain("count(*)");
});

test("query plans keep default and cross-engine semi-join limits", async () => {
	const left = addSqliteSource(`perf_left_${crypto.randomUUID()}`, ["a", "b"]);
	const right = addSqliteSource(`perf_right_${crypto.randomUUID()}`, ["a"]);
	const unbounded = await execute(scan(left));
	expect(unbounded.sql).toContain("LIMIT 10000");
	const logs = await loggedQueries(async () => {
		await execute(
			filter(scan(left), {
				op: "inPlan",
				arg: col("label"),
				plan: { kind: "project", input: scan(right), columns: [{ name: "label", expr: col("label") }] },
			}),
		);
	});
	expect(logs.some((line) => line.includes("LIMIT 100000"))).toBe(true);
});

test("grouped object set aggregates cap exact value buckets at 1000", async () => {
	const rows = Array.from({ length: 1005 }, (_, index) => [String(index), `bucket-${index}`]);
	const name = `perf_buckets_${crypto.randomUUID().replaceAll("-", "_")}`;
	addDataset(name, ["id", "category"], rows);
	await flush();
	const response = await request(
		{ handle: (await import("../services/object-set-service")).default.handle },
		"PUT",
		"/object-set-service/api/aggregate",
		{
			objectSet: { type: "base", base: { objectTypeId: name } },
			aggregation: {
				metrics: { count: { type: "count", count: {} } },
				subAggregations: {
					categories: {
						dimension: {
							type: "propertyValue",
							propertyValue: {
								propertyIdentifier: { propertyId: "category" },
								bucketing: { type: "exactValue", exactValue: {} },
							},
						},
						metrics: { count: { type: "count", count: {} } },
						subAggregations: {},
					},
				},
			},
		},
	);
	const body = await response.json();
	const buckets = body.result.subAggregations.categories.buckets;
	expect(buckets.length).toBe(1000);
	expect(body.result.metrics.count).toBe(1005);
});

test("paged services return slices and next tokens", async () => {
	const created = await request(aiFde, "POST", "/ai-fde/api/threads/create", {
		threadName: "perf paging",
		applicationType: "AI_FDE",
	});
	const threadId = (await created.json()).threadId;
	await request(aiFde, "PUT", `/ai-fde/api/threads/${threadId}/update`, {
		currentVersion: "1",
		itemIdsInOrder: ["a", "b", "c"],
		itemsToWrite: ["a", "b", "c"].map((id) => ({
			contextItemId: id,
			typeAndVersion: { contextItemType: "textMessage", contextItemVersion: 0 },
			content: [{ id, type: "textMessage", text: id }],
			fallbackMessages: [],
			childContextItemsOrder: [],
		})),
	});
	const graphql = await request(gateway, "POST", "/graphql-gateway/api/bulk", {
		operations: {
			op: "query ThreadContextItemsPageQuery($threadId: String!, $pageToken: PageToken, $pageSize: Int!) { aiFdeThreadV2(id: $threadId) { contextItemsV2(pageSize: $pageSize, pageToken: $pageToken) { contextItems { id } nextPageToken } } }",
		},
		requests: [{ hash: "op", variables: { threadId, pageSize: 2 } }],
	});
	const page = JSON.parse((await graphql.text()).trim().slice(5)).data.aiFdeThreadV2.contextItemsV2;
	expect(page.contextItems.map((item: { id: string }) => item.id)).toEqual(["a", "b"]);
	expect(page.nextPageToken).toBe("2");

	const tableDataset = addDataset(`perf_tables_${crypto.randomUUID().replaceAll("-", "_")}`, ["id", "name"], [["1", "one"]]);
	await flush();
	const tablesPage = await (await request(tables, "GET", "/tables/api/tables?limit=1&pageToken=0")).json();
	expect(tablesPage.tables.length).toBe(1);
	expect(tablesPage.nextPageToken).not.toBeNull();
	expect(tablesPage.tables[0].rid).toBeDefined();
	expect(tableDataset).toContain("perf_tables_");

	for (const repo of ["repo-a", "repo-b"]) await request(jemma, "POST", "/jemma/api/builds", { repositoryRid: repo });
	const builds = await (await request(jemma, "GET", "/jemma/api/builds/graph?pageSize=1")).json();
	expect(builds.values.length).toBe(1);
	expect(builds.nextPageToken).toBe("1");

	const objectName = `perf_scroll_${crypto.randomUUID().replaceAll("-", "_")}`;
	addDataset(objectName, ["id", "name"], [["1", "one"], ["2", "two"], ["3", "three"]]);
	await flush();
	const scroll = await (await request(phonograph2, "POST", "/phonograph2/api/scroll", {
		objectTypeId: objectName,
		pageSize: 2,
	})).json();
	expect(scroll.objects.length).toBe(2);
	expect(scroll.nextPageToken).toBe("2");
});

test("fusion context search reads at most 5000 rows per dataset", async () => {
	const name = `perf_fusion_${crypto.randomUUID().replaceAll("-", "_")}`;
	const datasetRid = addDataset(
		name,
		["id", "label"],
		Array.from({ length: 5005 }, (_, index) => [String(index), `row-${index}`]),
	);
	await flush();
	const response = await request(fusion, "POST", "/fusion/api/search/context-search", {
		sources: [],
		unresolvedSources: [{ unresolvedFoundry: { datasetRid, branchId: "master" } }],
		keywords: {},
		columnConstraints: {},
	});
	const body = await response.json();
	const [source] = body.results.__all;
	expect(source.entityMatches[0].matchingEntityIds.length).toBe(5000);
	expect(source.hitQueryLimit).toBe(true);
});
