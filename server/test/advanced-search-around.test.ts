import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extraSeedFiles, registerExtraSeed } from "../lib/seed-extra";
import {
	connections,
	datasetSources,
	linkTypeDefs,
	resources,
	restoreMissingFiles,
	schemas,
} from "../lib/store";
import type { Service } from "../router";
import advancedSearchAround from "../services/advanced-search-around";
import objectSets from "../services/object-set-service";

registerExtraSeed();
restoreMissingFiles(extraSeedFiles());

const call = async (
	service: Service,
	method: string,
	path: string,
	body: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path,
		method,
		body: async () => body,
	});
	expect(response?.status).toBe(200);
	return (await response?.json()) as any;
};

const customerOrderRequest = {
	originTypes: ["ri.ontology.main.object-type.customers"],
	steps: [
		{
			id: "orders-step",
			links: {
				type: "definedLinkType",
				definedLinkType: {
					linkTypes: [
						{
							linkTypeRid: "ri.ontology.main.link-type.customer-orders",
							linkDirection: "FORWARD",
						},
					],
				},
			},
			objectTypes: {
				type: "definedObjectType",
				definedObjectType: {
					objectTypes: ["ri.ontology.main.object-type.orders"],
				},
			},
		},
	],
	loops: [],
};

const temporarySet = async (objectRids: string[]) =>
	(
		await call(objectSets, "POST", "/object-set-service/api/objectSets/temporary", {
			objectSet: { type: "static", static: { objectRids } },
			timeToLive: "ONE_HOUR",
		})
	).objectSetRid as string;

test("advanced search-around plans dataset-backed ontology links", async () => {
	const result = await call(
		advancedSearchAround,
		"POST",
		"/advanced-search-around-service/api/generate-query-plan",
		customerOrderRequest,
	);
	expect(result.warnings).toEqual([]);
	expect(result.queryPaths).toHaveLength(1);
	expect(result.queryPaths[0]).toMatchObject({
		originType: "ri.ontology.main.object-type.customers",
		steps: [
			{
				abstractStepId: "orders-step",
				objectType: "ri.ontology.main.object-type.orders",
				linkType: {
					linkTypeRid: "ri.ontology.main.link-type.customer-orders",
					linkDirection: "FORWARD",
				},
			},
		],
	});
});

test("advanced search-around executes planned paths with real linked rows", async () => {
	const plan = await call(
		advancedSearchAround,
		"POST",
		"/advanced-search-around-service/api/generate-query-plan",
		customerOrderRequest,
	);
	const originObjectSet = await temporarySet([
		"ri.phonograph2-objects.main.object.customers.1",
	]);
	const result = await call(
		advancedSearchAround,
		"POST",
		"/advanced-search-around-service/api/execute-query",
		{
			queries: plan.queryPaths,
			originObjectSet,
			parameters: {},
		},
	);
	expect(result.originObjects).toEqual([
		"ri.phonograph2-objects.main.object.customers.1",
	]);
	expect(result.warnings).toEqual([]);
	expect(result.results).toHaveLength(1);
	expect(result.results[0].steps[0].objects.sort()).toEqual([
		"ri.phonograph2-objects.main.object.orders.1",
		"ri.phonograph2-objects.main.object.orders.6",
	]);
	expect(result.results[0].steps[0].links).toEqual([
		{
			linkTypeRid: "ri.ontology.main.link-type.customer-orders",
			sourceObjectRid: "ri.phonograph2-objects.main.object.customers.1",
			targetObjectRid: "ri.phonograph2-objects.main.object.orders.1",
		},
		{
			linkTypeRid: "ri.ontology.main.link-type.customer-orders",
			sourceObjectRid: "ri.phonograph2-objects.main.object.customers.1",
			targetObjectRid: "ri.phonograph2-objects.main.object.orders.6",
		},
	]);
});

test("advanced search-around status and debug planning use the service contract", async () => {
	await expect(
		call(
			advancedSearchAround,
			"GET",
			"/advanced-search-around-service/api/get-external-status",
			undefined,
		),
	).resolves.toEqual({ status: "HEALTHY", database: new URL(process.env.FOSSANTIR_PG as string).pathname.slice(1) });
	const result = await call(
		advancedSearchAround,
		"POST",
		"/advanced-search-around-service/api/generate-query-plan-debug",
		customerOrderRequest,
	);
	expect(result.queryPaths).toHaveLength(1);
	expect(result.queryPaths[0].steps[0].linkType.linkTypeRid).toBe(
		"ri.ontology.main.link-type.customer-orders",
	);
});

test("advanced search-around traverses virtual datasets through the query layer", async () => {
	const suffix = crypto.randomUUID().replaceAll("-", "_");
	const customers = `asa_customers_${suffix}`;
	const orders = `asa_orders_${suffix}`;
	const connectionRid = `ri.foundry.main.connection.${suffix}`;
	const customerDatasetRid = `ri.foundry.main.dataset.${customers}`;
	const orderDatasetRid = `ri.foundry.main.dataset.${orders}`;
	const linkId = `asa-customer-orders-${suffix}`;
	const directory = mkdtempSync(join(tmpdir(), "asa-query-layer-"));
	const path = join(directory, "source.sqlite");
	const db = new Database(path);
	db.exec(`
		CREATE TABLE customers (customer_id INTEGER, name TEXT);
		CREATE TABLE orders (order_id INTEGER, customer_id INTEGER, status TEXT);
		INSERT INTO customers VALUES (1, 'query-layer customer'), (2, 'other customer');
		INSERT INTO orders VALUES (10, 1, 'delivered'), (11, 1, 'shipped'), (12, 2, 'held');
	`);
	db.close();
	resources.push(
		{
			rid: customerDatasetRid,
			name: customers,
			type: "dataset",
			parent: null,
			createdBy: "test",
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		},
		{
			rid: orderDatasetRid,
			name: orders,
			type: "dataset",
			parent: null,
			createdBy: "test",
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		},
	);
	schemas.push(
		{
			datasetRid: customerDatasetRid,
			branchId: "master",
			fields: [
				{ name: "customer_id", type: "INTEGER", nullable: false },
				{ name: "name", type: "STRING", nullable: false },
			],
		},
		{
			datasetRid: orderDatasetRid,
			branchId: "master",
			fields: [
				{ name: "order_id", type: "INTEGER", nullable: false },
				{ name: "customer_id", type: "INTEGER", nullable: false },
				{ name: "status", type: "STRING", nullable: false },
			],
		},
	);
	connections.push({
		rid: connectionRid,
		name: "advanced search-around sqlite",
		type: "sqlite",
		config: { path },
		secretRef: null,
	});
	datasetSources.push(
		{
			datasetRid: customerDatasetRid,
			connectionRid,
			tableRef: "customers",
			query: null,
		},
		{
			datasetRid: orderDatasetRid,
			connectionRid,
			tableRef: "orders",
			query: null,
		},
	);
	linkTypeDefs.push({
		id: linkId,
		rid: `ri.ontology.main.link-type.${linkId}`,
		fromObjectType: customers,
		fromKey: "customer_id",
		toObjectType: orders,
		toKey: "customer_id",
		cardinality: "ONE_TO_MANY",
		metadata: {
			manyApiName: "orders",
			manyPluralDisplayName: "Orders",
			oneApiName: "customer",
			oneDisplayName: "Customer",
			onePluralDisplayName: "Customers",
		},
	});

	const request = {
		originTypes: [`ri.ontology.main.object-type.${customers}`],
		steps: [
			{
				id: "virtual-orders-step",
				links: {
					type: "definedLinkType",
					definedLinkType: {
						linkTypes: [
							{
								linkTypeRid: `ri.ontology.main.link-type.${linkId}`,
								linkDirection: "FORWARD",
							},
						],
					},
				},
				objectTypes: {
					type: "definedObjectType",
					definedObjectType: {
						objectTypes: [`ri.ontology.main.object-type.${orders}`],
					},
				},
			},
		],
		loops: [],
	};
	const plan = await call(
		advancedSearchAround,
		"POST",
		"/advanced-search-around-service/api/generate-query-plan",
		request,
	);
	const originObjectSet = await temporarySet([
		`ri.phonograph2-objects.main.object.${customers}.1`,
	]);
	const result = await call(
		advancedSearchAround,
		"POST",
		"/advanced-search-around-service/api/execute-query",
		{ queries: plan.queryPaths, originObjectSet, parameters: {} },
	);
	expect(result.results[0].steps[0].objects.sort()).toEqual([
		`ri.phonograph2-objects.main.object.${orders}.10`,
		`ri.phonograph2-objects.main.object.${orders}.11`,
	]);
});
