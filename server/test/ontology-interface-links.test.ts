import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import gateway from "../services/graphql-gateway";
import objects from "../services/object-set-service";
import ontologyMetadata from "../services/ontology-metadata";

registerExtraSeed();

const handle = async (
	service: typeof ontologyMetadata,
	path: string,
	payload: unknown,
	method = "POST",
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	} as never);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

const meta = async (path: string, payload: unknown = {}) =>
	(await handle(ontologyMetadata, `/ontology-metadata/api${path}`, payload)).json() as Promise<any>;

const graphql = async (name: string, variables: unknown) => {
	const response = await handle(gateway, "/graphql-gateway/api/bulk", {
		requests: [{ name, variables }],
	});
	const event = (await response.text()).trim().replace(/^data:/, "");
	return JSON.parse(event).data;
};

const count = async (objectSet: unknown) =>
	(
		await (
			await handle(objects, "/object-set-service/api/aggregate", {
				objectSet,
				aggregation: { metrics: { count: { type: "count", count: {} } } },
			}, "PUT")
		).json()
	).result.metrics.count as number;

const suffix = crypto.randomUUID().slice(0, 6);
const flat = {
	ontologyBranchRid: "ri.ontology.main.branch.fossantir-master",
	objectTypes: {},
	linkTypes: {},
	actionTypesToCreate: {},
	actionTypesToUpdate: {},
	actionTypesToDelete: [],
	sharedPropertyTypesToCreate: {},
	sharedPropertyTypesToUpdate: {},
	sharedPropertyTypesToDelete: [],
	interfaceTypesToCreate: {},
	interfaceTypesToUpdate: {},
	interfaceTypesToDelete: [],
	typeGroupsToCreate: {},
	typeGroupsToUpdate: {},
	typeGroupsToDelete: [],
};

test("interface links persist, are implemented by object types and drive search arounds and interface filters", async () => {
	const created = await meta("/ontology/v2/modify", {
		...flat,
		sharedPropertyTypesToCreate: {
			[`sp_${suffix}`]: {
				apiName: `label${suffix}`,
				displayMetadata: { displayName: "Label" },
				type: { type: "string", string: {} },
			},
		},
		interfaceTypesToCreate: {
			[`party_${suffix}`]: {
				apiName: `party${suffix}`,
				displayMetadata: { displayName: `Party ${suffix}` },
				propertiesV3: [
					{
						interfacePropertyTypeRidOrIdInRequest: `pp_${suffix}`,
						interfacePropertyTypeModification: {
							type: "sharedPropertyBasedPropertyType",
							sharedPropertyBasedPropertyType: {
								sharedPropertyTypeRidOrIdInRequest: `sp_${suffix}`,
								requireImplementation: false,
							},
						},
					},
				],
				links: [
					{
						id: { type: "idInRequest", idInRequest: `link_${suffix}` },
						metadata: {
							apiName: "purchases",
							displayName: "Purchases",
							description: "",
						},
						cardinality: "MANY",
						linkedEntityTypeRidOrIdInRequest: {
							type: "objectType",
							objectType: "orders",
						},
						required: false,
					},
				],
			},
			[`buyer_${suffix}`]: {
				apiName: `buyer${suffix}`,
				displayMetadata: { displayName: `Buyer ${suffix}` },
				extendsInterfaces: [`party_${suffix}`],
			},
		},
	});
	const partyRid = created.createdInterfaceTypes[`party_${suffix}`];
	const buyerRid = created.createdInterfaceTypes[`buyer_${suffix}`];
	const sharedRid = created.createdSharedPropertyTypes[`sp_${suffix}`];
	expect(partyRid).toBeTruthy();

	const loaded = await meta("/ontology/ontology/bulkLoadEntities", {
		interfaceTypes: [partyRid, buyerRid],
	});
	const party = loaded.interfaceTypes.find(
		(item: any) => item.interfaceType.rid === partyRid,
	).interfaceType;
	const buyer = loaded.interfaceTypes.find(
		(item: any) => item.interfaceType.rid === buyerRid,
	).interfaceType;
	expect(party.links).toHaveLength(1);
	const [link] = party.links;
	expect(link.metadata.apiName).toBe("purchases");
	expect(link.cardinality).toBe("MANY");
	expect(link.linkedEntityTypeId).toEqual({
		type: "objectType",
		objectType: "orders",
	});
	expect(party.allLinks.map((item: any) => item.rid)).toEqual([link.rid]);
	expect(buyer.links).toEqual([]);
	expect(buyer.allLinks.map((item: any) => item.rid)).toEqual([link.rid]);

	const objectId = `cust${suffix}`;
	const linkTypeId = `cust-orders-${suffix}`;
	const implemented = await meta("/ontology/v2/modify", {
		...flat,
		objectTypes: {
			[objectId]: {
				type: "create",
				create: {
					objectType: {
						id: objectId,
						apiName: objectId,
						displayMetadata: { displayName: "Cust" },
						primaryKeys: ["customer_id"],
						propertyTypes: {
							customer_id: {
								id: "customer_id",
								apiName: "customer_id",
								type: { type: "integer", integer: {} },
							},
							name: {
								id: "name",
								apiName: "name",
								type: { type: "string", string: {} },
							},
						},
						implementsInterfaces2: [
							{
								interfaceTypeRidOrIdInRequest: { type: "rid", rid: partyRid },
								propertiesV2: [],
								links: [],
								linksV2: [
									{
										interfaceLinkTypeRidOrIdInRequest: {
											type: "rid",
											rid: link.rid,
										},
										linkTypes: [
											{
												linkTypeRidOrId: { type: "id", id: linkTypeId },
												linkTypeSide: {
													type: "oneToManyLinkTypeSide",
													oneToManyLinkTypeSide: "ONE_SIDE",
												},
											},
										],
									},
								],
							},
						],
					},
				},
			},
		},
		objectTypeDatasources: {
			[objectId]: [
				{
					type: "create",
					create: {
						objectTypeDatasourceDefinition: {
							type: "datasetV2",
							datasetV2: {
								datasetRid: "ri.foundry.main.dataset.customers",
								propertyMapping: {
									customer_id: { type: "column", column: "customer_id" },
									name: { type: "column", column: "name" },
								},
							},
						},
					},
				},
			],
		},
		linkTypes: {
			[linkTypeId]: {
				type: "create",
				create: {
					linkType: {
						linkTypeId,
						definition: {
							type: "oneToMany",
							oneToMany: {
								cardinalityHint: "ONE_TO_MANY",
								oneSidePrimaryKeyToManySidePropertyMapping: {
									customer_id: "customer_id",
								},
								objectTypeIdOneSide: objectId,
								objectTypeIdManySide: "orders",
								manyToOneLinkMetadata: { apiName: `cust${suffix}` },
								oneToManyLinkMetadata: { apiName: `orders${suffix}` },
							},
						},
					},
				},
			},
		},
	});
	const objectRid = implemented.createdObjectTypes[objectId];
	const object = (
		await meta("/ontology/ontology/bulkLoadEntities", { objectTypes: [objectRid] })
	).objectTypes[0].objectType;
	expect(object.implementsInterfaces2[0].linksV2).toEqual({
		[link.rid]: [
			{
				linkTypeRid: `ri.ontology.main.link-type.${linkTypeId}`,
				startingFromLinkTypeSide: {
					type: "oneToManyLinkTypeSide",
					oneToManyLinkTypeSide: "ONE_SIDE",
				},
			},
		],
	});

	const customers = await count({
		type: "interfaceBase",
		interfaceBase: { interfaceTypeRid: partyRid },
	});
	expect(customers).toBe(
		await count({ type: "base", base: { objectTypeId: objectId } }),
	);
	expect(customers).toBeGreaterThan(0);
	const reached = await count({
		type: "interfaceLinkSearchAround",
		interfaceLinkSearchAround: {
			interfaceLinkTypeRid: link.rid,
			objectSet: {
				type: "asType",
				asType: {
					objectSet: { type: "base", base: { objectTypeId: objectId } },
					type: { type: "interfaceTypeRid", interfaceTypeRid: partyRid },
				},
			},
		},
	});
	expect(reached).toBeGreaterThan(0);
	expect(reached).toBe(
		await count({
			type: "searchAround",
			searchAround: {
				objectSet: { type: "base", base: { objectTypeId: objectId } },
				linkTypeRid: `ri.ontology.main.link-type.${linkTypeId}`,
				relationSide: "SOURCE",
			},
		}),
	);

	const rids = async (interfacesFilter: unknown, excluded: string[] = []) =>
		(
			await graphql("LoadInterfaceRidsByFilterQuery", {
				ontologyRid: "ri.ontology.main.ontology.fossantir",
				interfacesFilter,
				pageToken: null,
				excludedInterfaceRids: excluded,
			})
		).ontology.interfaces.values.map((item: any) => item.interfaceType.rid);
	expect(
		await rids({ type: "OR", clauses: [{ extendsInterface: partyRid, type: "OR" }] }),
	).toEqual([buyerRid]);
	expect(
		(
			await rids({ type: "OR", clauses: [{ property: sharedRid, type: "OR" }] })
		).sort(),
	).toEqual([partyRid, buyerRid].sort());
	expect(
		await rids(
			{ type: "OR", clauses: [{ property: sharedRid, type: "OR" }] },
			[partyRid],
		),
	).toEqual([buyerRid]);
	expect(
		await rids({
			type: "OR",
			clauses: [
				{ displayNameContains: `buyer ${suffix}`, apiNameContains: "zzz", type: "OR" },
			],
		}),
	).toEqual([buyerRid]);
});
