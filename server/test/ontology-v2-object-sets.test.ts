import { expect, test } from "bun:test";
import { extraSeedFiles, registerExtraSeed } from "../lib/seed-extra";
import { restoreMissingFiles } from "../lib/store";
import ontologyV2ObjectSets from "../services/ontology-v2-object-sets";

registerExtraSeed();
restoreMissingFiles(extraSeedFiles());

const call = async (action: string, body: unknown, ont = "fossantir") => {
	const path = `/api/v2/ontologies/${ont}/objectSets/${action}`;
	const url = new URL(`http://localhost${path}`);
	const response = await ontologyV2ObjectSets.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path,
		method: "POST",
		body: async () => body,
	});
	return { status: response?.status, body: (await response?.json()) as any };
};

const base = (objectType: string) => ({ type: "base", objectType });
const ascending = (field: string) => ({
	fields: [{ field, direction: "asc" }],
});
const customerIds = (result: { body: any }) =>
	result.body.data.map((o: any) => o.customer_id);
const customerRid = (id: number) =>
	`ri.phonograph2-objects.main.object.customers.${id}`;

test("base set loads typed objects with metadata fields", async () => {
	const result = await call("loadObjects", {
		objectSet: base("customers"),
		orderBy: ascending("customer_id"),
		pageSize: 3,
		select: ["name", "customer_id"],
	});
	expect(result.status).toBe(200);
	expect(result.body.totalCount).toBe("15");
	expect(result.body.data).toHaveLength(3);
	expect(result.body.data[0]).toEqual({
		name: "Maya Okafor",
		customer_id: 1,
		__rid: customerRid(1),
		__apiName: "customers",
		__primaryKey: 1,
	});
	expect(result.body.nextPageToken).toBeString();
});

test("two-page pagination covers every object once and ends without a token", async () => {
	const request = {
		objectSet: base("customers"),
		orderBy: { fields: [{ field: "customer_id", direction: "desc" }] },
		pageSize: 8,
	};
	const first = await call("loadObjects", request);
	expect(customerIds(first)).toEqual([15, 14, 13, 12, 11, 10, 9, 8]);
	const second = await call("loadObjects", {
		...request,
		pageToken: first.body.nextPageToken,
	});
	expect(customerIds(second)).toEqual([7, 6, 5, 4, 3, 2, 1]);
	expect(second.body.nextPageToken).toBeUndefined();
});

test("filter supports eq, range, in, isNull, contains and startsWith", async () => {
	const where = async (clause: unknown) =>
		customerIds(
			await call("loadObjects", {
				objectSet: {
					type: "filter",
					objectSet: base("customers"),
					where: clause,
				},
				orderBy: ascending("customer_id"),
			}),
		);
	expect(
		await where({ type: "eq", field: "segment", value: "enterprise" }),
	).toEqual([1, 6, 11]);
	expect(await where({ type: "gte", field: "customer_id", value: 14 })).toEqual(
		[14, 15],
	);
	expect(
		await where({ type: "in", field: "country", value: ["DE", "SE"] }),
	).toEqual([2, 5]);
	expect(
		await where({ type: "contains", field: "name", value: "okafor" }),
	).toEqual([1]);
	expect(
		await where({ type: "startsWith", field: "name", value: "ma" }),
	).toEqual([1]);
	expect(
		await where({
			type: "and",
			value: [
				{ type: "eq", field: "segment", value: "smb" },
				{ type: "not", value: { type: "eq", field: "country", value: "DE" } },
			],
		}),
	).toEqual([5, 9, 13]);
	expect(
		await where({ type: "isNull", field: "segment", value: false }),
	).toHaveLength(15);
});

test("union, intersect and subtract combine filtered sets", async () => {
	const segment = (value: string) => ({
		type: "filter",
		objectSet: base("customers"),
		where: { type: "eq", field: "segment", value },
	});
	const ids = async (objectSet: unknown) =>
		customerIds(
			await call("loadObjects", { objectSet, orderBy: ascending("customer_id") }),
		);
	expect(
		await ids({
			type: "union",
			objectSets: [segment("enterprise"), segment("smb")],
		}),
	).toEqual([1, 2, 5, 6, 9, 11, 13]);
	expect(
		await ids({
			type: "intersect",
			objectSets: [
				segment("consumer"),
				{
					type: "filter",
					objectSet: base("customers"),
					where: { type: "gt", field: "customer_id", value: 10 },
				},
			],
		}),
	).toEqual([12, 14, 15]);
	expect(
		await ids({
			type: "subtract",
			objectSets: [
				segment("enterprise"),
				{ type: "static", objects: [customerRid(6)] },
			],
		}),
	).toEqual([1, 11]);
});

test("static sets accept primary keys with an object type", async () => {
	const result = await call("loadObjects", {
		objectSet: { type: "static", objectType: "customers", objects: [2, 3] },
		orderBy: ascending("customer_id"),
	});
	expect(customerIds(result)).toEqual([2, 3]);
});

test("searchAround follows link types from either side", async () => {
	const orders = await call("loadObjects", {
		objectSet: {
			type: "searchAround",
			objectSet: {
				type: "filter",
				objectSet: base("customers"),
				where: { type: "eq", field: "customer_id", value: 1 },
			},
			link: "orders",
		},
		orderBy: ascending("order_id"),
	});
	expect(orders.body.data.map((o: any) => o.order_id)).toEqual([1, 6]);
	const customers = await call("loadObjects", {
		objectSet: {
			type: "searchAround",
			objectSet: {
				type: "filter",
				objectSet: base("orders"),
				where: { type: "in", field: "order_id", value: [1, 6, 2] },
			},
			link: "customer",
		},
		orderBy: ascending("customer_id"),
	});
	expect(customerIds(customers)).toEqual([1, 2]);
});

test("loadLinks lists linked object identifiers per source", async () => {
	const result = await call("loadLinks", {
		objectSet: {
			type: "filter",
			objectSet: base("customers"),
			where: { type: "in", field: "customer_id", value: [1, 2] },
		},
		links: ["orders"],
	});
	expect(result.status).toBe(200);
	const bySource = Object.fromEntries(
		result.body.data.map((entry: any) => [
			entry.sourceObject.__primaryKey,
			entry.linkedObjects
				.map((l: any) => l.targetObject.__primaryKey)
				.sort((a: number, b: number) => a - b),
		]),
	);
	expect(bySource).toEqual({ 1: [1, 6], 2: [2, 17] });
	expect(result.body.data[0].linkedObjects[0]).toMatchObject({
		linkType: "orders",
		targetObject: { __apiName: "orders" },
	});
});

test("temporary sets can be referenced from other sets", async () => {
	const created = await call("createTemporary", {
		objectSet: {
			type: "filter",
			objectSet: base("customers"),
			where: { type: "eq", field: "segment", value: "enterprise" },
		},
	});
	expect(created.body.objectSet).toStartWith(
		"ri.object-set.main.temporary-object-set.",
	);
	const result = await call("loadObjects", {
		objectSet: {
			type: "subtract",
			objectSets: [
				{ type: "reference", reference: created.body.objectSet },
				{ type: "static", objects: [customerRid(1)] },
			],
		},
		orderBy: ascending("customer_id"),
	});
	expect(customerIds(result)).toEqual([6, 11]);
});

test("snapshot pages stay stable and expose the same total", async () => {
	const request = {
		objectSet: base("customers"),
		orderBy: ascending("customer_id"),
		pageSize: 10,
		snapshot: true,
	};
	const first = await call("loadObjects", request);
	expect(first.body.totalCount).toBe("15");
	const second = await call("loadObjects", {
		...request,
		pageToken: first.body.nextPageToken,
	});
	expect(customerIds(second)).toEqual([11, 12, 13, 14, 15]);
	expect(second.body.nextPageToken).toBeUndefined();
});

test("multiple object types and interfaces endpoints return mixed data", async () => {
	const objectSet = {
		type: "union",
		objectSets: [
			{ type: "static", objectType: "customers", objects: [1] },
			{ type: "static", objectType: "orders", objects: [1] },
		],
	};
	const multi = await call("loadObjectsMultipleObjectTypes", { objectSet });
	expect(multi.body.data.map((o: any) => o.__apiName).sort()).toEqual([
		"customers",
		"orders",
	]);
	expect(multi.body.interfaceToObjectTypeMappings).toEqual({});
	const filtered = await call("loadObjectsOrInterfaces", {
		objectSet,
		selectedObjectTypes: ["orders"],
		excludeRid: true,
	});
	expect(filtered.body.data).toHaveLength(1);
	expect(filtered.body.data[0].__rid).toBeUndefined();
	expect(filtered.body.data[0].__apiName).toBe("orders");
});

test("errors use the public error envelope", async () => {
	const missingType = await call("loadObjects", { objectSet: base("nope") });
	expect(missingType.status).toBe(404);
	expect(missingType.body).toMatchObject({
		errorCode: "NOT_FOUND",
		errorName: "ObjectTypeNotFound",
	});
	const missingLink = await call("loadObjects", {
		objectSet: {
			type: "searchAround",
			objectSet: base("customers"),
			link: "nope",
		},
	});
	expect(missingLink.body.errorName).toBe("LinkTypeNotFound");
	const badToken = await call("loadObjects", {
		objectSet: base("customers"),
		pageToken: "zzz",
	});
	expect(badToken.status).toBe(400);
	expect(badToken.body.errorName).toBe("InvalidPageToken");
	const missingSet = await call("loadObjects", {
		objectSet: {
			type: "reference",
			reference: "ri.object-set.main.temporary-object-set.none",
		},
	});
	expect(missingSet.body.errorName).toBe("ObjectSetNotFound");
	const missingOntology = await call(
		"loadObjects",
		{ objectSet: base("customers") },
		"other",
	);
	expect(missingOntology.body.errorName).toBe("OntologyNotFound");
});
