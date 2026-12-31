import { expect, test } from "bun:test";
import { modifyOntology } from "../lib/ontology-changes";
import { registerExtraSeed } from "../lib/seed-extra";
import objects from "../services/object-set-service";

registerExtraSeed();

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await objects.handle({
		req: new Request(url, { method: "PUT" }),
		url,
		path,
		method: "PUT",
		body: async () => body,
	});
	return (response as Response).json();
};

const api = "/object-set-service/api";
const customers = { type: "base", base: { objectTypeId: "customers" } };
const orders = { type: "base", base: { objectTypeId: "orders" } };

const count = async (objectSet: unknown) =>
	(
		await call(`${api}/aggregate`, {
			objectSet,
			aggregation: { metrics: { count: { type: "count", count: {} } } },
		})
	).result.metrics.count as number;

const customerRid = "ri.phonograph2-objects.main.object.customers.1";
const customerLocator = (objectTypeRid: string, primaryKey: string) => ({
	type: "objectLocatorV2",
	objectLocatorV2: {
		objectTypeRid,
		objectPrimaryKey: {
			"ri.ontology.main.property.customers.customer_id": {
				type: "string",
				string: primaryKey,
			},
		},
	},
});

test("links lists the orders of a customer", async () => {
	const result = await call("/object-set-service/api/links", {
		objectIdentifiers: [{ type: "objectRid", objectRid: customerRid }],
		directedRelation: { relationId: "customer-orders", linkSide: "SOURCE" },
		objectSetContext: {},
		pageSize: 1000,
	});
	expect(result.results).toHaveLength(1);
	const { links } = result.results[0].loaded;
	expect(links.length).toBeGreaterThan(0);
	expect(result.totalLinks).toBe(links.length);
	for (const link of links) {
		expect(link.linkTypeRid).toBe("ri.ontology.main.link-type.customer-orders");
		expect(link.objectSideA.objectRid).toBe(customerRid);
		expect(link.objectSideB.objectRid).toStartWith(
			"ri.phonograph2-objects.main.object.orders.",
		);
	}
	const related = await count({
		type: "searchAround",
		searchAround: {
			objectSet: { type: "static", static: { objectRids: [customerRid] } },
			relationId: "customer-orders",
			relationSide: "SOURCE",
		},
	});
	expect(related).toBe(links.length);
});

test("links from the many side reach the single owner", async () => {
	const first = await call(`${api}/links`, {
		objectIdentifiers: [{ type: "objectRid", objectRid: customerRid }],
		directedRelation: { relationId: "customer-orders", linkSide: "SOURCE" },
	});
	const orderRid = first.results[0].loaded.links[0].objectSideB.objectRid;
	const back = await call(`${api}/links`, {
		objectIdentifiers: [{ type: "objectRid", objectRid: orderRid }],
		directedRelation: { relationId: "customer-orders", linkSide: "TARGET" },
	});
	const { links } = back.results[0].loaded;
	expect(links).toHaveLength(1);
	expect(links[0].objectSideA.objectRid).toBe(customerRid);
});

test("bulk links pages through located objects", async () => {
	const request = (pageToken?: string) =>
		call("/object-set-service/api/bulk-links", {
			objectSetContext: {},
			pageSize: 1,
			pageToken,
			linksRequests: [
				{
					directedLinkTypes: [
						{
							linkTypeRid: "ri.ontology.main.link-type.customer-orders",
							linkSide: "SOURCE",
						},
					],
					objects: {
						type: "objects",
						objects: [
							customerLocator("ri.ontology.main.object-type.customers", "1"),
							customerLocator("ri.ontology.main.object-type.customers", "2"),
						],
					},
				},
			],
		});
	const first = await request();
	expect(first.results).toHaveLength(1);
	expect(first.results[0].links.length).toBeGreaterThan(0);
	expect(first.pageToken).toBe("1");
	const second = await request(first.pageToken);
	expect(second.results).toHaveLength(1);
	expect(second.pageToken).toBeNull();
	expect(second.results[0].objectIdentifier).not.toEqual(
		first.results[0].objectIdentifier,
	);
});

test("searchAround follows links in both directions and chains", async () => {
	const total = await count(orders);
	const owners = await count({
		type: "searchAround",
		searchAround: {
			objectSet: orders,
			relationId: "customer-orders",
			relationSide: "TARGET",
		},
	});
	expect(owners).toBeGreaterThan(0);
	expect(owners).toBeLessThanOrEqual(await count(customers));
	const roundTrip = await count({
		type: "searchAround",
		searchAround: {
			relationId: "customer-orders",
			relationSide: "SOURCE",
			objectSet: {
				type: "searchAround",
				searchAround: {
					objectSet: orders,
					relationId: "customer-orders",
					relationSide: "TARGET",
				},
			},
		},
	});
	expect(roundTrip).toBe(total);
	const filtered = await count({
		type: "searchAround",
		searchAround: {
			relationId: "customer-orders",
			relationSide: "SOURCE",
			objectSet: {
				type: "filtered",
				filtered: {
					objectSet: customers,
					filter: {
						type: "exactMatch",
						exactMatch: {
							propertyId: "customer_id",
							terms: [{ type: "integer", integer: 1 }],
						},
					},
				},
			},
		},
	});
	expect(filtered).toBeGreaterThan(0);
	expect(filtered).toBeLessThan(total);
});

test("softLinkSearchAround joins on mapped properties", async () => {
	const joined = await count({
		type: "softLinkSearchAround",
		softLinkSearchAround: {
			objectSet: customers,
			propertyMapping: {
				fromProperty: {
					objectTypeRid: "ri.ontology.main.object-type.customers",
					propertyTypeRid: "customer_id",
				},
				toProperty: {
					objectTypeRid: "ri.ontology.main.object-type.orders",
					propertyTypeRid: "customer_id",
				},
			},
		},
	});
	expect(joined).toBe(await count(orders));
});

test("interfaceBase resolves object types implementing an interface", async () => {
	const suffix = Date.now().toString(36);
	const sharedId = `orderStatus${suffix}`;
	const interfaceId = `orderIface${suffix}`;
	const propertyId = `statusProp${suffix}`;
	const created = await modifyOntology({
		sharedPropertyTypesToCreate: {
			[sharedId]: {
				apiName: sharedId,
				displayMetadata: { displayName: "Order status", description: null },
				type: { type: "string", string: {} },
			},
		},
		interfaceTypesToCreate: {
			[interfaceId]: {
				apiName: interfaceId,
				displayMetadata: { displayName: "Order interface" },
				propertiesV3: [
					{
						interfacePropertyTypeRidOrIdInRequest: propertyId,
						interfacePropertyTypeModification: {
							type: "sharedPropertyBasedPropertyType",
							sharedPropertyBasedPropertyType: {
								sharedPropertyTypeRidOrIdInRequest: sharedId,
								requireImplementation: true,
							},
						},
					},
				],
			},
		},
	});
	const interfaceRid = created.createdInterfaceTypes[interfaceId];
	const interfacePropertyRid = `${interfaceRid.replace(
		".interface.",
		".interface-property.",
	)}.${propertyId}`;
	await modifyOntology({
		objectTypes: {
			orders: {
				type: "update",
				update: {
					rid: "ri.ontology.main.object-type.orders",
					objectType: {
						implementsInterfaces: [
							{
								interfaceTypeRid: interfaceRid,
								properties: {
									[propertyId]: { propertyTypeId: "status" },
								},
							},
						],
					},
				},
			},
		},
	});
	const objectSet = {
		type: "interfaceBase",
		interfaceBase: { interfaceTypeRid: interfaceRid },
	};
	const total = await count(objectSet);
	expect(total).toBe(await count(orders));
	const page = await call(`${api}/objectSets/objects/top/initial`, {
		objectSet,
		pageSize: 1,
		propertySet: {
			type: "selected",
			selected: { propertySelection: { propertyIds: [interfacePropertyRid] } },
		},
	});
	expect(page.totalResults).toBe(total);
	expect(Object.keys(page.results[0].properties)).toEqual([
		"ri.ontology.main.property.orders.status",
	]);
});

test("interfaceLinkSearchAround follows mapped implementing object links", async () => {
	const suffix = Date.now().toString(36);
	const interfaceId = `customerIface${suffix}`;
	const created = await modifyOntology({
		interfaceTypesToCreate: {
			[interfaceId]: {
				apiName: interfaceId,
				displayMetadata: { displayName: "Customer interface" },
			},
		},
	});
	const interfaceRid = created.createdInterfaceTypes[interfaceId];
	await modifyOntology({
		objectTypes: {
			customers: {
				type: "update",
				update: {
					rid: "ri.ontology.main.object-type.customers",
					objectType: {
						implementsInterfaces: [{ interfaceTypeRid: interfaceRid }],
					},
				},
			},
		},
	});
	const related = await count({
		type: "interfaceLinkSearchAround",
		interfaceLinkSearchAround: {
			objectSet: { type: "interfaceBase", interfaceBase: { interfaceTypeRid: interfaceRid } },
			linkTypeRid: "ri.ontology.main.link-type.customer-orders",
			relationSide: "SOURCE",
		},
	});
	expect(related).toBe(await count(orders));
});

test("unknown object set types resolve to nothing", async () => {
	for (const objectSet of [
		{ type: "methodInput", methodInput: {} },
		{ type: "somethingNew", somethingNew: {} },
		{ type: "interfaceBase", interfaceBase: { interfaceTypeRid: "x" } },
		{ type: "referencedVersioned", referencedVersioned: {} },
	]) {
		expect(await count(objectSet)).toBe(0);
		const page = await call(`${api}/objectSets/objects/top/initial`, {
			objectSet,
			pageSize: 10,
		});
		expect(page.totalResults).toBe(0);
	}
	expect(
		await count({
			type: "asType",
			asType: {
				objectSet: orders,
				type: {
					type: "objectTypeRid",
					objectTypeRid: "ri.ontology.main.object-type.orders",
				},
			},
		}),
	).toBe(await count(orders));
});
