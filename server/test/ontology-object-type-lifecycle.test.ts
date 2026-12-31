import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import gateway from "../services/graphql-gateway";
import ontologyMetadata from "../services/ontology-metadata";

registerExtraSeed();

const meta = async (path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/ontology-metadata/api${path}`);
	const response = await ontologyMetadata.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return response.json() as Promise<Record<string, any>>;
};

const loadType = async (objectTypeId: string) => {
	const data = await meta("/ontology/ontology/bulkLoadEntities", {
		objectTypes: [{ identifier: { objectTypeId, type: "objectTypeId" } }],
	});
	return data.objectTypes[0] as Record<string, any> | undefined;
};

const column = (name: string) => ({ type: "column", column: name });
const property = (id: string, displayName: string, type: string) => ({
	id,
	apiName: id,
	displayMetadata: { displayName, visibility: "NORMAL" },
	status: { type: "experimental", experimental: {} },
	type: { type, [type]: {} },
	typeClasses: [],
	indexedForSearch: true,
});

const draft = (clientId: string, columns: string[]) => ({
	objectTypes: {
		[clientId]: {
			type: "create",
			create: {
				objectType: {
					id: clientId,
					apiName: "Catalog",
					displayMetadata: {
						displayName: "Catalog item",
						pluralDisplayName: "Catalog items",
					},
					primaryKeys: ["product_id"],
					titlePropertyTypeId: "name",
					status: { type: "experimental", experimental: {} },
					propertyTypes: Object.fromEntries(
						columns.map((name) => [
							name,
							property(
								name,
								name,
								name === "product_id"
									? "integer"
									: name === "unit_price"
										? "double"
										: "string",
							),
						]),
					),
				},
			},
		},
	},
	objectTypeDatasources: {
		[clientId]: [
			{
				type: "create",
				create: {
					objectTypeDatasourceDefinition: {
						type: "datasetV2",
						datasetV2: {
							datasetRid: "ri.foundry.main.dataset.products",
							propertyMapping: Object.fromEntries(
								columns.map((name) => [name, column(name)]),
							),
						},
					},
				},
			},
		],
	},
});

test("created object type is addressable by its client id, backed by the datasource dataset", async () => {
	const clientId = `id-${crypto.randomUUID()}`;
	const result = await meta(
		"/ontology/v2/modify",
		draft(clientId, ["product_id", "sku", "name", "category", "unit_price"]),
	);
	expect(result.createdObjectTypes[clientId]).toBe(
		"ri.ontology.main.object-type.Catalog",
	);
	for (const id of [clientId, "Catalog"]) {
		const entry = await loadType(id);
		const objectType = entry?.objectType;
		expect(objectType.apiName).toBe("Catalog");
		expect(Object.keys(objectType.propertyTypes)).toHaveLength(5);
		expect(objectType.titlePropertyTypeRid).toBe(
			"ri.ontology.main.property.Catalog.name",
		);
		expect(entry?.datasources[0].datasource.dataset.datasetRid).toBe(
			"ri.foundry.main.dataset.products",
		);
	}
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			requests: [
				{
					name: "ObjectTypeRedirectQuery",
					query:
						"query ObjectTypeRedirectQuery($id: String!) {\n  objectTypeV2(identifier: {id: $id}) {\n    ontology {\n      rid\n      _id\n    }\n    owningBranch {\n      ontologyBranch {\n        rid\n        isDefaultBranch\n        globalBranch {\n          name\n          _id\n        }\n        ontology {\n          rid\n          _id\n        }\n        _id\n      }\n      _id\n    }\n    _id\n  }\n}",
					variables: { id: clientId },
				},
			],
		}),
	} as never);
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	const redirect = JSON.parse(event ?? "{}").data.objectTypeV2;
	expect(redirect.owningBranch.ontologyBranch.isDefaultBranch).toBe(true);
	expect(redirect.ontology.rid).toBe("ri.ontology.main.ontology.fossantir");
});

test("modify drops and adds properties on an existing object type", async () => {
	const clientId = `id-${crypto.randomUUID()}`;
	await meta(
		"/ontology/v2/modify",
		draft(clientId, ["product_id", "sku", "name", "category"]),
	);
	const before = await loadType("Catalog");
	expect(Object.keys(before?.objectType.propertyTypes)).toHaveLength(4);

	const next = draft(clientId, ["product_id", "name", "unit_price"]);
	const updated = await meta("/ontology/v2/modify", {
		objectTypes: {
			Catalog: {
				type: "update",
				update: {
					rid: "ri.ontology.main.object-type.Catalog",
					objectType: next.objectTypes[clientId].create.objectType,
				},
			},
		},
		objectTypeDatasources: {
			Catalog: [
				{
					type: "update",
					update: {
						rid: "ri.ontology.main.datasource.Catalog",
						...next.objectTypeDatasources[clientId][0].create,
					},
				},
			],
		},
	});
	expect(updated.createdObjectTypes).toEqual({});
	const after = await loadType("Catalog");
	expect(Object.keys(after?.objectType.propertyTypes).sort()).toEqual([
		"ri.ontology.main.property.Catalog.name",
		"ri.ontology.main.property.Catalog.product_id",
		"ri.ontology.main.property.Catalog.unit_price",
	]);
	expect(
		Object.keys(after?.datasources[0].datasource.dataset.propertyMapping).sort(),
	).toEqual([
		"ri.ontology.main.property.Catalog.name",
		"ri.ontology.main.property.Catalog.product_id",
		"ri.ontology.main.property.Catalog.unit_price",
	]);
});

test("deleting an object type removes it from loads", async () => {
	const clientId = `id-${crypto.randomUUID()}`;
	await meta("/ontology/v2/modify", draft(clientId, ["product_id", "name"]));
	expect(await loadType("Catalog")).toBeDefined();
	const response = await meta("/ontology/v2/modify", {
		objectTypes: {
			"ri.ontology.main.object-type.Catalog": {
				type: "delete",
				delete: { rid: "ri.ontology.main.object-type.Catalog" },
			},
		},
	});
	expect(response.ontologyVersion).toContain("fossantir-");
	expect(await loadType("Catalog")).toBeUndefined();
});
