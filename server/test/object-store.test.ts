import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { flushObjectEdits } from "../lib/object-changes";
import {
	objectScan,
	objectStoreEdits,
	objectStoreStatus,
	settleObjectStore,
	warmObjectStore,
} from "../lib/object-store";
import {
	branches,
	files,
	linkTypeDefs,
	notifyTransactionCommit,
	objectTypeDefs,
	type Resource,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import { execute } from "../query/executor";
import { col, filter } from "../query/plan";
import { pageObjectSet } from "../services/object-set-service";
import writeback from "../services/objects-writeback";
import aggregate from "../services/ontology-v2-aggregate";

const suffix = crypto.randomUUID().slice(0, 8);

type FieldSpec = { name: string; type: string; nullable: boolean };

const register = (id: string, fields: FieldSpec[]) => {
	const datasetRid = `ri.foundry.main.dataset.${id}`;
	const ts = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name: id,
		type: "dataset",
		parent: "ri.compass.main.folder.datasets",
		createdBy: "test",
		createdAt: ts,
		updatedAt: ts,
		description: "",
	} as unknown as Resource);
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${id}`,
		datasetRid,
		parentBranchId: null,
		createdAt: ts,
	});
	schemas.push({ datasetRid, branchId: "master", fields });
	objectTypeDefs.push({
		id,
		rid: `ri.ontology.main.object-type.${id}`,
		datasetRid,
		primaryKey: fields[0].name,
		titleProperty: null,
		displayName: id,
		pluralDisplayName: id,
		properties: fields,
	});
	return {
		id,
		datasetRid,
		primaryKey: fields[0].name,
		fields,
	};
};

const commit = (
	datasetRid: string,
	type: "SNAPSHOT" | "APPEND",
	csv: string,
) => {
	const txn = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	const ts = new Date().toISOString();
	transactions.push({
		rid: txn,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type,
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: `${txn}.csv`,
		datasetRid,
		transactionRid: txn,
		sizeBytes: csv.length,
		content: csv,
	});
	notifyTransactionCommit(datasetRid);
	return txn;
};

const customers = register(`store_customers_${suffix}`, [
	{ name: "cid", type: "STRING", nullable: false },
	{ name: "region", type: "STRING", nullable: true },
]);
const orders = register(`store_orders_${suffix}`, [
	{ name: "oid", type: "STRING", nullable: false },
	{ name: "customer", type: "STRING", nullable: true },
	{ name: "qty", type: "INTEGER", nullable: true },
	{ name: "placed", type: "TIMESTAMP", nullable: true },
	{ name: "due", type: "DATE", nullable: true },
	{ name: "paid", type: "BOOLEAN", nullable: true },
]);
linkTypeDefs.push({
	id: `store_link_${suffix}`,
	rid: `ri.ontology.main.link-type.store_link_${suffix}`,
	fromObjectType: customers.id,
	fromKey: "cid",
	toObjectType: orders.id,
	toKey: "customer",
	cardinality: "ONE_TO_MANY",
	metadata: {},
});

commit(customers.datasetRid, "SNAPSHOT", "cid,region\nc1,north\nc2,south\n");
commit(
	orders.datasetRid,
	"SNAPSHOT",
	[
		"oid,customer,qty,placed,due,paid",
		"o1,c1,5,2024-01-02T10:00:00Z,2024-02-01,true",
		"o2,c1,12,2024-01-03 11:30:00,2024-02-02,false",
		"o3,c2,7,,2024-02-03,true",
		"o4,c2,oops,2024-01-05T00:00:00Z,,",
	].join("\n"),
);

const base = (id: string) => ({ type: "base", base: { objectTypeId: id } });
const pks = async (set: unknown, sort: unknown[] = []) =>
	(await pageObjectSet(set, sort, 100)).rids.map((rid) =>
		decodeURIComponent(rid.split(".").at(-1) ?? ""),
	);

const snapshotOf = async (set: unknown) =>
	(await pageObjectSet(set, [], 100)).objects.map((o) => o.properties);

const ordersFiltered = {
	type: "filtered",
	filtered: {
		objectSet: base(orders.id),
		filter: {
			type: "range",
			range: { propertyId: "qty", gte: { type: "integer", integer: 6 } },
		},
	},
};

const aroundNorth = {
	type: "searchAround",
	searchAround: {
		objectSet: {
			type: "filtered",
			filtered: {
				objectSet: base(customers.id),
				filter: {
					type: "exactMatch",
					exactMatch: { propertyId: "region", terms: ["north"] },
				},
			},
		},
		linkTypeRid: `ri.ontology.main.link-type.store_link_${suffix}`,
	},
};

let fallbackRows: unknown[] = [];

test("serves dataset reads until the type is indexed", async () => {
	const plan = objectScan(orders);
	expect(plan.kind === "scan" && plan.engine).toBeFalsy();
	fallbackRows = await snapshotOf(base(orders.id));
	expect(fallbackRows).toHaveLength(4);
	await settleObjectStore();
	const status = objectStoreStatus().find((s) => s.typeId === orders.id);
	expect(status?.state).toBe("READY");
	expect(status?.rows).toBe(4);
	expect(status?.indexed).toContain("oid");
	expect(status?.indexed).toContain("customer");
});

test("reads from the store match dataset reads", async () => {
	objectScan(customers);
	await settleObjectStore();
	const plan = objectScan(orders);
	expect(plan.kind === "scan" && plan.engine).toBe(`objstore:${orders.id}`);
	const result = await execute(filter(plan, { op: "true" }));
	expect(result.engine).toBe("objstore");
	expect(await snapshotOf(base(orders.id))).toEqual(fallbackRows as never);
	expect(await pks(ordersFiltered)).toEqual(["o2", "o3"]);
	expect(
		await pks(base(orders.id), [
			{ propertyId: "qty", sortOrder: "DESCENDING" },
		]),
	).toEqual(["o2", "o3", "o1", "o4"]);
	expect(await pks(aroundNorth)).toEqual(["o1", "o2"]);
	const sql = await execute({
		kind: "project",
		input: objectScan(orders),
		columns: [{ name: "due", expr: col("due") }],
	});
	expect(sql.rows.map((r) => r[0])).toContain("2024-02-01");
});

test("appends sync incrementally", async () => {
	commit(orders.datasetRid, "APPEND", "oid,customer,qty,placed,due,paid\no5,c1,20,,,\n");
	expect(objectScan(orders).kind === "scan" && (objectScan(orders) as { engine?: string }).engine).toBeFalsy();
	await settleObjectStore();
	const status = objectStoreStatus().find((s) => s.typeId === orders.id);
	expect(status?.mode).toBe("incremental");
	expect(status?.rows).toBe(5);
	expect(await pks(aroundNorth)).toEqual(["o1", "o2", "o5"]);
});

test("writeback edits land in the store", async () => {
	const url = new URL("http://localhost/actions/api/actions");
	const response = await writeback.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			actionTypeRid: `ri.actions.main.action-type.modify-${orders.id}`,
			parameters: { oid: "o1", qty: 99 },
		}),
	});
	expect(response?.status).toBe(200);
	await flushObjectEdits();
	const plan = objectScan(orders);
	expect((plan as { engine?: string }).engine).toBe(`objstore:${orders.id}`);
	const result = await execute(
		filter(plan, { op: "eq", left: col("oid"), right: { op: "lit", value: "o1" } }),
	);
	const qty = result.columns.findIndex((c) => c.name === "qty");
	expect(result.rows[0][qty]).toBe(99);
	expect(await pks(ordersFiltered)).toEqual(["o1", "o2", "o3", "o5"]);
	const [logged] = await objectStoreEdits(orders.id);
	expect(logged.kind).toBe("modify");
	expect(logged.primary_key).toBe("o1");
	expect(logged.after?.qty).toBe("99");
	expect(logged.before?.qty).toBe("5");
	expect(logged.action_rid).toStartWith("ri.actions.main.action.");
});

test("a snapshot rebuilds the table", async () => {
	commit(orders.datasetRid, "SNAPSHOT", "oid,customer,qty,placed,due,paid\nz1,c2,1,,,\n");
	await settleObjectStore();
	const status = objectStoreStatus().find((s) => s.typeId === orders.id);
	expect(status?.mode).toBe("full");
	expect(await pks(base(orders.id))).toEqual(["z1"]);
});

test("object-set aggregations span several types in one sql query", async () => {
	const returns = register(`store_returns_${suffix}`, [
		{ name: "rid", type: "STRING", nullable: false },
		{ name: "customer", type: "STRING", nullable: true },
		{ name: "qty", type: "INTEGER", nullable: true },
	]);
	commit(
		returns.datasetRid,
		"SNAPSHOT",
		"rid,customer,qty\nr1,c1,3\nr2,c9,4\n",
	);
	objectScan(returns);
	await settleObjectStore();
	const url = new URL(
		"http://localhost/api/v2/ontologies/ont/objectSets/aggregate",
	);
	const response = await aggregate.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			objectSet: {
				type: "union",
				union: { objectSets: [base(orders.id), base(returns.id)] },
			},
			aggregation: [
				{ type: "count", name: "n" },
				{ type: "sum", field: "qty", name: "total" },
				{ type: "exactDistinct", field: "customer", name: "people" },
			],
			groupBy: [{ type: "exact", field: "customer" }],
		}),
	});
	const body = (await response?.json()) as {
		data: { group: { customer: string }; metrics: { value: number }[] }[];
	};
	const byCustomer = Object.fromEntries(
		body.data.map((item) => [
			item.group.customer,
			item.metrics.map((m) => m.value),
		]),
	);
	expect(byCustomer.c1).toEqual([1, 3, 1]);
	expect(byCustomer.c2).toEqual([1, 1, 1]);
	expect(byCustomer.c9).toEqual([1, 4, 1]);
});

const searchOf =(id: string, where: unknown) =>
	pks({ type: "filtered", filtered: { objectSet: base(id), filter: where } });

test("contains, prefix and word search use the store's text indexes", async () => {
	expect(
		await searchOf(customers.id, { type: "phrase", phrase: { phrase: "ORT" } }),
	).toEqual(["c1"]);
	expect(
		await searchOf(customers.id, {
			type: "prefixOnLastToken",
			prefixOnLastToken: { propertyId: "region", query: "sou" },
		}),
	).toEqual(["c2"]);
	expect(
		await searchOf(customers.id, {
			type: "multiMatch",
			multiMatch: { query: "nor zzz" },
		}),
	).toEqual(["c1"]);
	expect(
		await searchOf(customers.id, { type: "phrase", phrase: { phrase: "%" } }),
	).toEqual([]);
	const plan = objectScan(customers);
	expect((plan as { engine?: string }).engine).toBe(`objstore:${customers.id}`);
});

test("parquet files stream into the store", async () => {
	const dir = mkdtempSync(join(tmpdir(), "objstore-parquet-"));
	const path = join(dir, "rows.parquet");
	const instance = await DuckDBInstance.create(":memory:");
	const connection = await instance.connect();
	await connection.run(
		`COPY (SELECT 'p' || range AS pid, range::INTEGER AS n FROM range(5000)) TO '${path}' (FORMAT PARQUET)`,
	);
	connection.closeSync();
	const parts = register(`store_parquet_${suffix}`, [
		{ name: "pid", type: "STRING", nullable: false },
		{ name: "n", type: "INTEGER", nullable: true },
	]);
	const txn = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	const ts = new Date().toISOString();
	transactions.push({
		rid: txn,
		datasetRid: parts.datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	const bytes = new Uint8Array(readFileSync(path));
	files.push({
		path: "rows.parquet",
		datasetRid: parts.datasetRid,
		transactionRid: txn,
		sizeBytes: bytes.length,
		content: "",
		bytes,
	});
	objectScan(parts);
	await settleObjectStore();
	expect(objectStoreStatus().find((s) => s.typeId === parts.id)?.rows).toBe(
		5000,
	);
	const result = await execute({
		kind: "aggregate",
		input: objectScan(parts),
		groupBy: [],
		metrics: [{ name: "total", fn: "sum", expr: col("n") }],
	});
	expect(Number(result.rows[0][0])).toBe((4999 * 5000) / 2);
});

test("non-master branches get their own indexed table", async () => {
	const txn = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	const ts = new Date().toISOString();
	transactions.push({
		rid: txn,
		datasetRid: orders.datasetRid,
		branchId: "dev",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: "dev.csv",
		datasetRid: orders.datasetRid,
		transactionRid: txn,
		sizeBytes: 0,
		content: "oid,customer,qty,placed,due,paid\nd1,c1,40,,,\nd2,c2,41,,,\n",
	});
	const fallback = await execute(objectScan(orders, "dev"));
	expect(fallback.engine).toBe("duckdb");
	await settleObjectStore();
	const plan = objectScan(orders, "dev");
	expect((plan as { engine?: string }).engine).toBe(
		`objstore:${orders.id}@dev`,
	);
	const result = await execute({
		kind: "sort",
		input: plan,
		keys: [{ expr: col("oid") }],
	});
	const oid = result.columns.findIndex((c) => c.name === "oid");
	expect(result.rows.map((row) => row[oid])).toEqual(["d1", "d2"]);
	expect((objectScan(orders) as { engine?: string }).engine).toBe(
		`objstore:${orders.id}`,
	);
});

test("warming indexes used types before their first read", async () => {
	const linked = register(`store_warm_${suffix}`, [
		{ name: "wid", type: "STRING", nullable: false },
	]);
	const unused = { ...linked, id: `store_unused_${suffix}` };
	commit(linked.datasetRid, "SNAPSHOT", "wid\nw1\nw2\nw3\n");
	await warmObjectStore([linked, unused]);
	expect((objectScan(linked) as { engine?: string }).engine).toBe(
		`objstore:${linked.id}`,
	);
	expect(objectStoreStatus().some((s) => s.typeId === unused.id)).toBe(false);
});

test("a page reports the full total whether or not it holds every row", async () => {
	const all = await pageObjectSet(base(customers.id), [], 100);
	const partial = await pageObjectSet(base(customers.id), [], 1);
	const exact = await pageObjectSet(base(customers.id), [], all.total);
	expect(all.rids).toHaveLength(all.total);
	expect(all.next).toBeNull();
	expect(partial.rids).toHaveLength(1);
	expect(partial.total).toBe(all.total);
	expect(partial.next).toBe("1");
	expect(exact.total).toBe(all.total);
	expect(exact.next).toBeNull();
	const rest = await pageObjectSet(base(customers.id), [], 100, partial.next);
	expect([...partial.rids, ...rest.rids]).toEqual(all.rids);
	expect(rest.total).toBe(all.total);
});
