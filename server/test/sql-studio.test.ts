import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerVirtualDataset } from "../lib/sources";
import { extraSeedFiles, registerExtraSeed } from "../lib/seed-extra";
import { connections, restoreMissingFiles, type Connection } from "../lib/store";
import sqlServer from "../services/foundry-sql-server";

const dir = mkdtempSync(join(tmpdir(), "fossantir-sql-studio-"));

const call = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/foundry-sql-server/api${path}`);
	const method = payload === undefined ? "GET" : "POST";
	const response = await sqlServer.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error("unhandled SQL endpoint");
	return response;
};

test("SQL Studio decodes filtered and sorted Arrow results with their inputs", async () => {
	const response = await call("/sql-endpoint/v1/queries/query", {
		querySpec: {
			query:
				"SELECT origin, delay_min FROM flights WHERE delay_min > 10 ORDER BY delay_min DESC",
		},
		executionParams: { resultFormat: "ARROW", resultMode: "AUTO" },
	});
	const data = await response.json();
	const table = tableFromIPC(Buffer.from(data.sync.result, "base64"));
	expect(table.toArray().map((row) => row.toJSON())).toEqual([
		{ origin: "BOS", delay_min: 45 },
		{ origin: "JFK", delay_min: 12 },
	]);
	expect(Object.keys(data.sync.queryStructure.inputs)).toEqual([
		"ri.foundry.main.dataset.flights",
	]);
});

test("async SQL returns a ready ticket and binary Arrow stream", async () => {
	const data = await (
		await call("/sql-endpoint/v1/queries/query", {
			query: "SELECT * FROM flights",
			executionParams: { resultMode: "ASYNC", rowLimit: 1 },
		})
	).json();
	const status = await (
		await call("/sql-endpoint/v1/queries/status", data.async.queryHandle)
	).json();
	const stream = await call(
		"/sql-endpoint/v1/queries/stream",
		status.status.ready.tickets[0],
	);
	expect(stream.headers.get("content-type")).toBe("application/octet-stream");
	expect(tableFromIPC(new Uint8Array(await stream.arrayBuffer())).numRows).toBe(
		1,
	);
});

test("canceling an async SQL query returns a canceled status union", async () => {
	const data = await (
		await call("/sql-endpoint/v1/queries/query", {
			query: "SELECT * FROM flights",
			executionParams: { resultMode: "ASYNC" },
		})
	).json();
	const canceled = await (
		await call("/sql-endpoint/v1/queries/cancel", data.async.queryHandle)
	).json();
	expect(canceled.status.type).toBe("canceled");
	const status = await (
		await call("/sql-endpoint/v1/queries/status", data.async.queryHandle)
	).json();
	expect(status.status.type).toBe("canceled");
	const stream = await call(
		"/sql-endpoint/v1/queries/stream",
		data.async.queryHandle,
	);
	expect(stream.status).toBe(409);
});

test("validation queries do not enter the paginated query history and history survives restart", async () => {
	const persisted = `SELECT '${crypto.randomUUID()}' AS saved_query`;
	await call("/sql-endpoint/v1/queries/query", { query: persisted });
	const query = "SELECT 987654 AS validation";
	await call("/sql-endpoint/v1/queries/query", {
		query,
		executionParams: { dryRun: true },
	});
	const data = await (await call("/user-history?limit=1")).json();
	expect(data.history).toHaveLength(1);
	expect(data.history[0].sql).toBe(persisted);
	expect(data.nextPageToken).toBe("1");

	const restarted = (
		await import(`../services/foundry-sql-server?restart=${Date.now()}`)
	).default as typeof sqlServer;
	const url = new URL("http://localhost/foundry-sql-server/api/user-history?limit=1");
	const after = await restarted.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => undefined,
	});
	expect((await after.json()).history[0].sql).toBe(persisted);
});

test(
	"SQL resolves seed datasets by bare and backticked table name",
	async () => {
		registerExtraSeed();
		restoreMissingFiles(extraSeedFiles());
		for (const query of [
			"SELECT count(*) AS c FROM orders",
			"SELECT count(*) AS c FROM `orders`",
		]) {
			const data = await (await call("/queries/query", { query })).json();
			expect(data.rows).toEqual([[24]]);
			expect(Object.keys(data.sync.queryStructure.inputs)).toEqual([
				"ri.foundry.main.dataset.orders",
			]);
		}
	},
	15_000,
);

test("SQL Studio can stage a mixed local and SQLite query into Arrow", async () => {
	const path = join(dir, "mixed.sqlite");
	const db = new Database(path);
	db.run("create table tags (id integer, tag text)");
	db.run("insert into tags values (1, 'fast'), (2, 'slow'), (99, 'orphan')");
	db.close();
	const connection: Connection = {
		rid: "ri.magritte..source.sql-studio-mixed-sqlite",
		name: "sql studio mixed sqlite",
		type: "sqlite",
		config: { path },
		secretRef: null,
	};
	connections.push(connection);
	await registerVirtualDataset({
		connection,
		table: "main.tags",
		datasetRid: "ri.foundry.main.dataset.sql-studio-mixed-tags",
		name: "sql_studio_mixed_tags",
		parent: "ri.compass.main.folder.home",
	});
	const response = await call("/sql-endpoint/v1/queries/query", {
		query:
			"SELECT flights.origin, sql_studio_mixed_tags.tag FROM flights JOIN sql_studio_mixed_tags ON flights.flight_id = sql_studio_mixed_tags.id ORDER BY flights.flight_id",
		executionParams: { resultFormat: "ARROW" },
	});
	const data = await response.json();
	expect(response.status).toBe(200);
	const table = tableFromIPC(Buffer.from(data.sync.result, "base64"));
	expect(table.toArray().map((row) => row.toJSON())).toEqual([
		{ origin: "JFK", tag: "fast" },
		{ origin: "SFO", tag: "slow" },
	]);
	expect(Object.keys(data.sync.queryStructure.inputs).sort()).toEqual([
		"ri.foundry.main.dataset.flights",
		"ri.foundry.main.dataset.sql-studio-mixed-tags",
	]);
});

test("SQL syntax errors include the client-facing Conjure message", async () => {
	const response = await call("/sql-endpoint/v1/queries/query", {
		query: "SELECT missing FROM flights",
	});
	expect(response.status).toBe(400);
	expect((await response.json()).parameters.userFriendlyMessage).toContain(
		"missing",
	);
});

test("Spark-style SHOW TABLES and DESCRIBE table return dataset metadata", async () => {
	const show = await (
		await call("/sql-endpoint/v1/queries/query", {
			query: "SHOW TABLES",
		})
	).json();
	expect(show.rows.some((row: unknown[]) => row[1] === "flights")).toBe(true);
	const describe = await (
		await call("/sql-endpoint/v1/queries/query", {
			query: "DESCRIBE flights",
		})
	).json();
	expect(describe.columns.map((column: { name: string }) => column.name)).toEqual([
		"col_name",
		"data_type",
		"comment",
	]);
	expect(describe.rows).toEqual(
		expect.arrayContaining([["flight_id", "integer", ""]]),
	);
});

test("worksheets retain staging, versions, project placement and private deletion", async () => {
	process.env.FOSSANTIR_SQL_STUDIO_DB = ":memory:";
	const { resolveSqlStudio, default: service } = await import(
		"../services/sql-studio"
	);
	const created = resolveSqlStudio("SaveSqlWorksheetMutation", {
		name: "Regression worksheet",
		content: "SELECT 1",
		location: { scratch: true },
	})?.createSqlWorksheetV2;
	expect(created?.latestVersionV2?.content).toBe("SELECT 1");
	const worksheetRid = created?.rid;
	expect(worksheetRid).toMatch(/^ri\.foundry-sql-server\.main\.worksheet\./);
	resolveSqlStudio("WorksheetUpdateMutation", {
		worksheetRid,
		content: "SELECT 2",
	});
	const committed = resolveSqlStudio("CommitSqlWorksheetMutation", {
		worksheetRid,
	})?.commitSqlWorksheetStagingContentV2;
	expect(committed?.latestVersionV2?.content).toBe("SELECT 2");
	expect(committed?.versionsV2.values).toHaveLength(2);
	expect(committed?.userStagingV2).toBeNull();
	const saved = resolveSqlStudio("SaveSqlWorksheetMutation", {
		worksheetRid,
		name: "Saved query",
		folderRid: "ri.compass.main.folder.proj-demo",
	})?.saveScratchSqlWorksheetV2;
	expect(saved?.scratchMetadataV2).toBeNull();
	expect(saved?.metadata?.path).toContain("Demo Project/Saved query");
	const url = new URL(
		`http://localhost/foundry-sql-server/api/worksheets/scratch/bulk?worksheetRids=${worksheetRid}`,
	);
	await service.handle({
		req: new Request(url, { method: "DELETE" }),
		url,
		path: url.pathname,
		method: "DELETE",
		body: async () => ({}),
	});
	expect(
		resolveSqlStudio("SqlStudioWorksheetQuery", { worksheetRid })?.sqlWorksheet
			?.rid,
	).toBe(worksheetRid);
	const scratch = resolveSqlStudio("CreateSqlWorksheetMutation", {
		name: "Delete me",
		content: "SELECT 3",
		location: { scratch: true },
	})?.createSqlWorksheetV2;
	url.searchParams.set("worksheetRids", scratch?.rid ?? "");
	await service.handle({
		req: new Request(url, { method: "DELETE" }),
		url,
		path: url.pathname,
		method: "DELETE",
		body: async () => ({}),
	});
	expect(
		resolveSqlStudio("SqlWorksheetSelectScratchWorksheetQuery", {})
			?.sqlScratchWorksheetsV2?.values,
	).toHaveLength(0);
});

test("worksheets isolate private scratchpads and staging across users and branches", async () => {
	process.env.FOSSANTIR_SQL_STUDIO_DB = ":memory:";
	const { userContext } = await import("../lib/current-user");
	const { resolveSqlStudio } = await import("../services/sql-studio");
	const alice = {
		id: "00000000-0000-4000-8000-000000000101",
		username: "alice",
		displayName: "Alice",
		email: "alice@fossantir.local",
		realm: "fossantir",
		status: "active" as const,
		roles: ["user"],
		groupIds: [],
		attributes: {},
	};
	const bob = {
		...alice,
		id: "00000000-0000-4000-8000-000000000102",
		username: "bob",
		displayName: "Bob",
	};
	const aliceScratch = userContext.run(
		alice,
		() =>
			resolveSqlStudio("CreateSqlWorksheetMutation", {
				name: "Alice private",
				content: "SELECT 'alice'",
				location: { scratch: true },
			})?.createSqlWorksheetV2,
	);
	expect(aliceScratch?.rid).toBeDefined();
	const bobScratchList = userContext.run(
		bob,
		() =>
			resolveSqlStudio("SqlWorksheetSelectScratchWorksheetQuery", {})
				?.sqlScratchWorksheetsV2?.values,
	);
	expect(
		bobScratchList?.some((w: { rid: string }) => w.rid === aliceScratch?.rid),
	).toBe(false);
	expect(
		userContext.run(bob, () =>
			resolveSqlStudio("SqlStudioWorksheetQuery", {
				worksheetRid: aliceScratch?.rid,
			}),
		),
	).toBeUndefined();

	const shared = userContext.run(
		alice,
		() =>
			resolveSqlStudio("CreateSqlWorksheetMutation", {
				name: "Shared project query",
				content: "SELECT 1",
				location: { folderRid: "ri.compass.main.folder.proj-demo" },
				branch: "DEFAULT",
			})?.createSqlWorksheetV2,
	);
	const sharedRid = shared?.rid ?? "";
	userContext.run(alice, () =>
		resolveSqlStudio("WorksheetUpdateMutation", {
			worksheetRid: sharedRid,
			content: "SELECT 'branch-feature'",
			branch: "ri.branch.main.branch.feature-1",
		}),
	);
	expect(
		userContext.run(
			bob,
			() =>
				resolveSqlStudio("SqlStudioWorksheetQuery", {
					worksheetRid: sharedRid,
					branch: "ri.branch.main.branch.feature-1",
				})?.sqlWorksheet?.userStagingV2,
		),
	).toBeNull();
	userContext.run(alice, () =>
		resolveSqlStudio("CommitSqlWorksheetMutation", {
			worksheetRid: sharedRid,
			branch: "ri.branch.main.branch.feature-1",
		}),
	);
	expect(
		userContext.run(
			alice,
			() =>
				resolveSqlStudio("SqlStudioWorksheetQuery", {
					worksheetRid: sharedRid,
					branch: "DEFAULT",
				})?.sqlWorksheet?.latestVersionV2?.content,
		),
	).toBe("SELECT 1");
	expect(
		userContext.run(
			alice,
			() =>
				resolveSqlStudio("SqlStudioWorksheetQuery", {
					worksheetRid: sharedRid,
					branch: "ri.branch.main.branch.feature-1",
				})?.sqlWorksheet?.latestVersionV2?.content,
		),
	).toBe("SELECT 'branch-feature'");
});

test("Arrow results preserve integers outside the signed 32 bit range", async () => {
	const data = await (
		await call("/sql-endpoint/v1/queries/query", {
			query: "SELECT 4294967296 AS large_number",
		})
	).json();
	const table = tableFromIPC(Buffer.from(data.sync.result, "base64"));
	expect(table.getChild("large_number")?.get(0)).toBe(4294967296n);
});

test("SQL Studio branch picker gets a concrete default branch", async () => {
	const { resolveQuery } = await import("../services/graphql-gateway");
	const raw = resolveQuery(
		`query BranchSelectSearchQuery($filter: GlobalBranchDropdownSearchFilter!, $pageToken: PageToken) {
			globalBranches: globalBranchDropdownSearchByCreatedAtDescending(filter: $filter, pageToken: $pageToken) {
				values {
					rid
					name
					status
					ontologyBranchV2 {
						datasourceBranchName
						ontology {
							displayName
						}
					}
				}
				nextPageToken
			}
		}`,
		{ filter: {}, pageToken: null },
	) as { globalBranches: unknown };
	const data = { globalBranches: await raw.globalBranches } as {
		globalBranches: {
			values: {
				name: string;
				status: string;
				ontologyBranchV2: { datasourceBranchName: string };
			}[];
			nextPageToken: string | null;
		};
	};
	expect(data.globalBranches.nextPageToken).toBeNull();
	expect(data.globalBranches.values).toHaveLength(1);
	expect(data.globalBranches.values[0].name).toBe("Main");
	expect(data.globalBranches.values[0].status).toBe("OPEN");
	expect(data.globalBranches.values[0].ontologyBranchV2.datasourceBranchName).toBe(
		"master",
	);
});
