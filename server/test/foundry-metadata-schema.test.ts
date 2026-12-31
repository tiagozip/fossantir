import { expect, test } from "bun:test";
import { migrate } from "../db";
import { files, schemas, transactions } from "../lib/store";
import metadata from "../services/foundry-metadata";

await migrate();

const call = async (path: string, method: string, body: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	return metadata.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => body,
	});
};

test("schema batch keeps unknown keys and rebuilds at endTransactionRid", async () => {
	const rid = `ri.foundry.main.dataset.schema-history-${crypto.randomUUID()}`;
	const oldTxn = `${rid}.txn1`;
	const newTxn = `${rid}.txn2`;
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "new_value", type: "STRING", nullable: true },
		],
	});
	transactions.push(
		{
			rid: oldTxn,
			datasetRid: rid,
			branchId: "master",
			status: "COMMITTED",
			type: "SNAPSHOT",
			startedAt: "2024-01-01T00:00:00.000Z",
			closedAt: "2024-01-01T00:00:01.000Z",
		},
		{
			rid: newTxn,
			datasetRid: rid,
			branchId: "master",
			status: "COMMITTED",
			type: "APPEND",
			startedAt: "2024-01-02T00:00:00.000Z",
			closedAt: "2024-01-02T00:00:01.000Z",
		},
	);
	files.push(
		{
			datasetRid: rid,
			transactionRid: oldTxn,
			path: "data.csv",
			sizeBytes: 9,
			content: "id\n1\n",
		},
		{
			datasetRid: rid,
			transactionRid: newTxn,
			path: "data.csv",
			sizeBytes: 17,
			content: "id,new_value\n2,x\n",
		},
	);
	const known = {
		datasetAndBranchId: { datasetRid: rid, branchId: "master" },
		endTransactionRid: oldTxn,
		versionId: "client-key-version",
	};
	const unknown = {
		datasetAndBranchId: {
			datasetRid: "ri.foundry.main.dataset.missing",
			branchId: "master",
		},
		versionId: "missing-version",
	};
	const response = await call(
		"/foundry-metadata/api/schemas/batch/schemas",
		"POST",
		[known, unknown],
	);
	expect(await response?.json()).toEqual({
		entries: [
			{
				key: known,
				value: {
					branchId: "master",
					transactionRid: oldTxn,
					versionId: expect.any(String),
					schema: {
						fieldSchemaList: [
							{
								name: "id",
								type: "INTEGER",
								nullable: false,
								customMetadata: {},
							},
						],
						primaryKey: null,
						dataFrameReaderClass:
							"com.palantir.foundry.spark.input.ParquetDataFrameReader",
						customMetadata: { format: "parquet", options: {} },
					},
				},
			},
			{ key: unknown, value: null },
		],
	});
});

test("carryOverSchema returns schema identifiers", async () => {
	const rid = `ri.foundry.main.dataset.carry-over-${crypto.randomUUID()}`;
	const txn = `${rid}.txn1`;
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [{ name: "value", type: "STRING", nullable: true }],
	});
	transactions.push({
		rid: txn,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: "2024-01-01T00:00:00.000Z",
		closedAt: "2024-01-01T00:00:01.000Z",
	});
	const response = await call(
		`/foundry-metadata/api/schemas/datasets/${rid}/branches/master/carryOverSchema`,
		"PUT",
	);
	expect(await response?.json()).toEqual({
		transactionRid: txn,
		versionId: expect.any(String),
		schema: {
			fieldSchemaList: [
				{
					name: "value",
					type: "STRING",
					nullable: true,
					customMetadata: {},
				},
			],
			primaryKey: null,
			dataFrameReaderClass:
				"com.palantir.foundry.spark.input.ParquetDataFrameReader",
			customMetadata: { format: "parquet", options: {} },
		},
	});
});
