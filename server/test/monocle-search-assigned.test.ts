import { expect, test } from "bun:test";
import { modifyOntology } from "../lib/ontology-changes";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/foundry-search/api${path}`);
	const response = await dispatch(
		new Request(url, { method: "POST", body: JSON.stringify(payload) }),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("ontology v1 searches filter all six persisted entity kinds", async () => {
	const suffix = crypto.randomUUID().replaceAll("-", "");
	const name = `assigned${suffix}`;
	const created = await modifyOntology({
		objectTypes: {
			object: {
				type: "create",
				create: {
					objectType: {
						apiName: name,
						displayMetadata: { displayName: name },
						primaryKeys: ["id"],
						propertyTypes: {
							id: {
								apiName: "id",
								type: { type: "string", string: {} },
							},
						},
					},
				},
			},
		},
		sharedPropertyTypes: {
			shared: {
				type: "create",
				create: {
					sharedPropertyType: {
						apiName: name,
						displayMetadata: { displayName: name },
					},
				},
			},
		},
		interfaceTypes: {
			face: {
				type: "create",
				create: {
					interfaceType: {
						apiName: name,
						displayMetadata: { displayName: name },
					},
				},
			},
		},
		typeGroups: {
			group: {
				type: "create",
				create: {
					typeGroup: {
						apiName: name,
						displayMetadata: { displayName: name },
					},
				},
			},
		},
		actionTypesToCreate: {
			action: { apiName: name, displayMetadata: { displayName: name } },
		},
	});
	const action = await call("/ontology/v1/search/actionTypes", {
		searchText: name,
	});
	expect(action.actionTypes[0].actionType.metadata.apiName).toBe(name);
	const objects = await call("/ontology/v1/search/objectTypes", {
		includedObjectTypeRids: [created.createdObjectTypes.object],
	});
	expect(objects.objectTypes[0].objectType.apiName).toBe(name);
	expect(
		(
			await call("/ontology/v1/search/objectTypes", {
				includedObjectTypeRids: [created.createdObjectTypes.object],
				clause: { type: "displayName", displayName: "absent-object-name" },
			})
		).objectTypes,
	).toHaveLength(0);
	expect(
		(await call("/ontology/v1/search/actionTypes", { searchText: "absent-action-name" }))
			.actionTypes,
	).toHaveLength(0);
	for (const [path, key, rid] of [
		["/ontology/v1/search/interfaceTypes", "interfaceType", created.createdInterfaceTypes.face],
		["/ontology/v1/search/sharedPropertyTypes", "sharedPropertyType", created.createdSharedPropertyTypes.shared],
		["/ontology/v1/search/typeGroups", "typeGroup", created.createdTypeGroups.group],
	] as const) {
		const result = await call(path, { searchText: name });
		const field = path.split("/").at(-1) as string;
		expect(result[field][0][key].rid).toBe(rid);
		expect((await call(path, { searchText: "absent-entity-name" }))[field]).toHaveLength(0);
	}
	const links = await call("/ontology/v1/search/linkTypes", {
		searchText: "flight-origin",
	});
	expect(links.linkTypes.length).toBeGreaterThan(0);
	expect(
		(await call("/ontology/v1/search/linkTypes", { searchText: "absent-link-name" }))
			.linkTypes,
	).toHaveLength(0);
});
