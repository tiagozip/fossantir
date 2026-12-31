import { expect, test } from "bun:test";
import {
	objectScan,
	objectStoreStatus,
	settleObjectStore,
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
import { pageObjectSet } from "../services/object-set-service";
import aggregate from "../services/ontology-v2-aggregate";

const enabled = process.env.FOSSANTIR_PERF === "1";
const total = Number(process.env.FOSSANTIR_PERF_ROWS ?? "1000000");
const owners = 10_000;
const statuses = ["open", "paid", "shipped", "returned", "void"];
const suffix = crypto.randomUUID().slice(0, 8);

type FieldSpec = { name: string; type: string; nullable: boolean };

const register = (id: string, fields: FieldSpec[], csv: string) => {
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
	const txn = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	transactions.push({
		rid: txn,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: "data.csv",
		datasetRid,
		transactionRid: txn,
		sizeBytes: csv.length,
		content: csv,
	});
	notifyTransactionCommit(datasetRid);
	return { id, datasetRid, primaryKey: fields[0].name, fields };
};

const timed = async <T>(label: string, work: () => Promise<T>) => {
	const started = performance.now();
	const value = await work();
	const ms = performance.now() - started;
	console.log(`[perf] ${label} ${ms.toFixed(0)}ms`);
	return { value, ms };
};

test.skipIf(!enabled)(
	`indexes and queries ${total} objects of one type`,
	async () => {
		const customerLines = ["cid,region"];
		for (let i = 0; i < owners; i++)
			customerLines.push(`c${i},${i % 7 === 0 ? "north" : "south"}`);
		const orderLines = ["oid,customer,qty,status,placed"];
		const start = Date.UTC(2024, 0, 1);
		for (let i = 0; i < total; i++)
			orderLines.push(
				`o${i},c${i % owners},${i % 100},${statuses[i % statuses.length]},${new Date(start + (i % 525_600) * 60_000).toISOString()}`,
			);
		const customers = register(
			`perf_customers_${suffix}`,
			[
				{ name: "cid", type: "STRING", nullable: false },
				{ name: "region", type: "STRING", nullable: true },
			],
			`${customerLines.join("\n")}\n`,
		);
		const orders = register(
			`perf_orders_${suffix}`,
			[
				{ name: "oid", type: "STRING", nullable: false },
				{ name: "customer", type: "STRING", nullable: true },
				{ name: "qty", type: "INTEGER", nullable: true },
				{ name: "status", type: "STRING", nullable: true },
				{ name: "placed", type: "TIMESTAMP", nullable: true },
			],
			`${orderLines.join("\n")}\n`,
		);
		orderLines.length = 0;
		linkTypeDefs.push({
			id: `perf_link_${suffix}`,
			rid: `ri.ontology.main.link-type.perf_link_${suffix}`,
			fromObjectType: customers.id,
			fromKey: "cid",
			toObjectType: orders.id,
			toKey: "customer",
			cardinality: "ONE_TO_MANY",
			metadata: {},
		});
		objectScan(customers);
		objectScan(orders);
		const sync = await timed("sync", () => settleObjectStore());
		const status = objectStoreStatus().find((s) => s.typeId === orders.id);
		expect(status?.state).toBe("READY");
		expect(status?.rows).toBe(total);
		expect(sync.ms).toBeLessThan(240_000);

		const base = { type: "base", base: { objectTypeId: orders.id } };
		const first = await timed("page 100 with total", () =>
			pageObjectSet(base, [], 100),
		);
		expect(first.value.total).toBe(total);
		expect(first.value.objects).toHaveLength(100);
		expect(first.ms).toBeLessThan(2_000);

		const byKey = await timed("lookup by primary key", () =>
			pageObjectSet(
				{
					type: "static",
					static: {
						objectRids: [
							`ri.phonograph2-objects.main.object.${orders.id}.o${total - 1}`,
						],
					},
				},
				[],
				10,
			),
		);
		expect(byKey.value.total).toBe(1);
		expect(byKey.ms).toBeLessThan(500);

		const filtered = await timed("range filter sorted desc", () =>
			pageObjectSet(
				{
					type: "filtered",
					filtered: {
						objectSet: base,
						filter: {
							type: "and",
							and: {
								filters: [
									{
										type: "range",
										range: {
											propertyId: "qty",
											gte: { type: "integer", integer: 98 },
										},
									},
									{
										type: "exactMatch",
										exactMatch: { propertyId: "status", terms: ["paid"] },
									},
								],
							},
						},
					},
				},
				[{ propertyId: "placed", sortOrder: "DESCENDING" }],
				50,
			),
		);
		expect(filtered.value.total).toBe(
			Array.from({ length: total }, (_, i) => i).filter(
				(i) => i % 100 >= 98 && statuses[i % statuses.length] === "paid",
			).length,
		);
		expect(filtered.ms).toBeLessThan(3_000);

		const around = await timed("search around 1 customer", () =>
			pageObjectSet(
				{
					type: "searchAround",
					searchAround: {
						objectSet: {
							type: "static",
							static: {
								objectRids: [
									`ri.phonograph2-objects.main.object.${customers.id}.c42`,
								],
							},
						},
						linkTypeRid: `ri.ontology.main.link-type.perf_link_${suffix}`,
					},
				},
				[],
				20,
			),
		);
		expect(around.value.total).toBe(total / owners);
		expect(around.ms).toBeLessThan(1_000);

		const wide = await timed("search around a region", () =>
			pageObjectSet(
				{
					type: "searchAround",
					searchAround: {
						objectSet: {
							type: "filtered",
							filtered: {
								objectSet: { type: "base", base: { objectTypeId: customers.id } },
								filter: {
									type: "exactMatch",
									exactMatch: { propertyId: "region", terms: ["north"] },
								},
							},
						},
						linkTypeRid: `ri.ontology.main.link-type.perf_link_${suffix}`,
					},
				},
				[],
				20,
			),
		);
		const northCustomers = Math.ceil(owners / 7);
		expect(wide.value.total).toBe(northCustomers * (total / owners));
		expect(wide.ms).toBeLessThan(5_000);

		const phrase = await timed("phrase contains search", () =>
			pageObjectSet(
				{
					type: "filtered",
					filtered: {
						objectSet: base,
						filter: { type: "phrase", phrase: { phrase: "o99999" } },
					},
				},
				[],
				20,
			),
		);
		expect(phrase.value.total).toBe(
			Array.from({ length: total }, (_, i) => `o${i}`).filter((id) =>
				id.includes("o99999"),
			).length,
		);
		expect(phrase.ms).toBeLessThan(1_000);

		const words = await timed("word search", () =>
			pageObjectSet(
				{
					type: "filtered",
					filtered: {
						objectSet: base,
						filter: { type: "multiMatch", multiMatch: { query: "o424242" } },
					},
				},
				[],
				20,
			),
		);
		expect(words.value.total).toBe(total > 424_242 ? 1 : 0);
		expect(words.ms).toBeLessThan(1_000);

		const url = new URL(
			`http://localhost/api/v2/ontologies/ont/objects/${orders.id}/aggregate`,
		);
		const grouped = await timed("aggregate by status", async () => {
			const response = await aggregate.handle({
				url,
				path: url.pathname,
				method: "POST",
				req: new Request(url, { method: "POST" }),
				body: async () => ({
					aggregation: [
						{ type: "count", name: "n" },
						{ type: "avg", field: "qty", name: "avg" },
					],
					groupBy: [{ type: "exact", field: "status" }],
				}),
			});
			return (await response?.json()) as {
				data: { group: { status: string }; metrics: { value: number }[] }[];
			};
		});
		expect(grouped.value.data).toHaveLength(statuses.length);
		expect(
			grouped.value.data.reduce((sum, item) => sum + item.metrics[0].value, 0),
		).toBe(total);
		expect(grouped.ms).toBeLessThan(3_000);
	},
	600_000,
);
