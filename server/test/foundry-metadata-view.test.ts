import { expect, test } from "bun:test";
import { migrate } from "../db";
import { files, schemas, transactions } from "../lib/store";
import metadata from "../services/foundry-metadata";

await migrate();

const rid = `ri.foundry.main.dataset.column-metadata-${crypto.randomUUID()}`;
schemas.push({
	datasetRid: rid,
	branchId: "master",
	fields: [
		{ name: "flight_id", type: "INTEGER", nullable: false },
		{ name: "origin", type: "STRING", nullable: true },
	],
});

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

test("column metadata namespace lists every schema column", async () => {
	const response = await call(
		`/foundry-metadata/api/metadata/datasets/${rid}/branches/master/view/namespace/foundryColumnMetadata`,
		"GET",
	);
	expect(await response?.json()).toEqual({
		flight_id: { typeclasses: [] },
		origin: { typeclasses: [] },
	});
});

test("every column metadata entry carries a typeclasses array", async () => {
	const namespaced = await call(
		`/foundry-metadata/api/metadata/datasets/${rid}/branches/master/view/namespace/foundryColumnMetadata`,
		"GET",
	);
	for (const value of Object.values(
		(await namespaced?.json()) as Record<string, { typeclasses: unknown }>,
	))
		expect(Array.isArray(value.typeclasses)).toBe(true);

	const batched = await call(
		"/foundry-metadata/api/metadata/batch/namespaced-dataset-view-metadatas",
		"POST",
		[{ datasetRid: rid, branchId: "master", namespace: "foundryColumnMetadata" }],
	);
	const { entries } = (await batched?.json()) as {
		entries: Array<{ value: Record<string, { typeclasses: unknown }> }>;
	};
	for (const value of Object.values(entries[0].value))
		expect(Array.isArray(value.typeclasses)).toBe(true);
});

test("column metadata writes persist per column and read back", async () => {
	const base = `/foundry-metadata/api/metadata/datasets/${rid}/branches/master/view`;
	const written = await call(
		`${base}/namespace/foundryColumnMetadata?replace=false`,
		"POST",
		{ origin: { typeclasses: [], description: "departure airport IATA code" } },
	);
	expect(written?.status).toBe(204);

	const namespace = await call(
		`${base}/namespace/foundryColumnMetadata`,
		"GET",
	);
	expect(await namespace?.json()).toEqual({
		flight_id: { typeclasses: [] },
		origin: {
			description: "departure airport IATA code",
			typeclasses: [],
		},
	});

	const view = await call(`${base}?namespaces=foundryColumnMetadata`, "GET");
	expect(await view?.json()).toEqual({
		foundryColumnMetadata: {
			flight_id: { typeclasses: [] },
			origin: {
				description: "departure airport IATA code",
				typeclasses: [],
			},
		},
	});
});

test("column metadata merges a column and replaces on replace=true", async () => {
	const base = `/foundry-metadata/api/metadata/datasets/${rid}/branches/master/view/namespace/foundryColumnMetadata`;
	await call(`${base}?replace=false`, "POST", {
		flight_id: { typeclasses: [{ kind: "tag", name: "pk" }] },
	});
	const merged = await call(base, "GET");
	expect(await merged?.json()).toEqual({
		flight_id: { typeclasses: [{ kind: "tag", name: "pk" }] },
		origin: {
			description: "departure airport IATA code",
			typeclasses: [],
		},
	});

	await call(`${base}?replace=true`, "POST", {
		origin: { description: "origin" },
	});
	const replaced = await call(base, "GET");
	expect(await replaced?.json()).toEqual({
		flight_id: { typeclasses: [] },
		origin: { description: "origin", typeclasses: [] },
	});
});

test("column metadata rejects a non-object body", async () => {
	const response = await call(
		`/foundry-metadata/api/metadata/datasets/${rid}/branches/master/view/namespace/foundryColumnMetadata`,
		"POST",
		[],
	);
	expect(response?.status).toBe(400);
});

test("batch column metadata preserves request keys and schemas", async () => {
	const request = {
		datasetRid: rid,
		branchId: "master",
		namespace: "foundryColumnMetadata",
	};
	const response = await call(
		"/foundry-metadata/api/metadata/batch/namespaced-dataset-view-metadatas",
		"POST",
		[request],
	);
	expect(await response?.json()).toEqual({
		entries: [
			{
				key: request,
				value: {
					flight_id: { typeclasses: [] },
					origin: { description: "origin", typeclasses: [] },
				},
			},
		],
	});
});

test("view metadata can be read by version id and end transaction", async () => {
	const versionedRid = `ri.foundry.main.dataset.versioned-view-${crypto.randomUUID()}`;
	schemas.push({
		datasetRid: versionedRid,
		branchId: "master",
		fields: [{ name: "old_col", type: "STRING", nullable: true }],
	});
	transactions.push({
		rid: `${versionedRid}.txn1`,
		datasetRid: versionedRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: "2024-01-01T00:00:00.000Z",
		closedAt: "2024-01-01T00:00:01.000Z",
	});
	files.push({
		datasetRid: versionedRid,
		transactionRid: `${versionedRid}.txn1`,
		path: "data.csv",
		sizeBytes: 11,
		content: "old_col\na\n",
	});
	const base = `/foundry-metadata/api/metadata/datasets/${versionedRid}/branches/master/view`;
	const endRid = `${versionedRid}.txn1`;
	await call(
		`/foundry-metadata/api/metadata/datasets/${versionedRid}/branches/master/view/namespace/foundryColumnMetadata?endTransactionRid=${encodeURIComponent(endRid)}`,
		"POST",
		{
			old_col: { description: "historical" },
		},
	);
	const latest = await call(
		`/foundry-metadata/api/metadata/datasets/${versionedRid}/branches/master/view/${encodeURIComponent(endRid)}/latestid`,
		"GET",
	);
	expect(latest?.status).toBe(200);
	const { versionId } = await latest!.json();
	await call(`/foundry-metadata/api/metadata/datasets/${versionedRid}/branches/master/view/namespace/foundryColumnMetadata?replace=true`, "POST", {
		old_col: { description: "head" },
	});
	const versioned = await call(
		`${base}/namespace/foundryColumnMetadata?versionId=${versionId}`,
		"GET",
	);
	expect(await versioned?.json()).toEqual({
		old_col: { description: "historical", typeclasses: [] },
	});
	const atEnd = await call(
		`${base}/namespace/foundryColumnMetadata?endTransactionRid=${encodeURIComponent(endRid)}`,
		"GET",
	);
	expect(await atEnd?.json()).toEqual({
		old_col: { description: "historical", typeclasses: [] },
	});
	const all = await (await call(`/foundry-metadata/api/metadata/datasets/${versionedRid}/branches/master/view/all`, "GET"))?.json();
	expect(all).toEqual([
		{
			namespace: "foundryColumnMetadata",
			metadata: { old_col: { description: "head", typeclasses: [] } },
			versionId: expect.any(String),
			endTransactionRid: endRid,
		},
	]);
	const deleted = await call(`/foundry-metadata/api/metadata/datasets/${versionedRid}/branches/master/view/version/${versionId}`, "DELETE");
	expect(deleted?.status).toBe(204);
	const afterDelete = await call(
		`${base}/namespace/foundryColumnMetadata?versionId=${versionId}`,
		"GET",
	);
	expect(await afterDelete?.json()).toEqual({
		old_col: { typeclasses: [] },
	});
});
