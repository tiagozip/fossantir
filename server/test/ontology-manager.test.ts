import { expect, test } from "bun:test";
import { derivedFields } from "../lib/geo";
import { schemaOf } from "../lib/store";
import type { Service } from "../router";
import ontology from "../services/ontology-metadata";
import phonograph from "../services/phonograph2";

const request = async (
	service: Service,
	path: string,
	payload = {},
	method = "POST",
) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

test("ontology manager startup has a system version and organization settings", async () => {
	const { ontologies } = await request(ontology, "/ontology/v2/load/all");
	const info = ontologies["ri.ontology.main.ontology.fossantir"];
	expect(info.currentSystemOntologyVersion).toBe(info.currentOntologyVersion);
	expect(
		info.externalMappingConfigurations.flatMap((value: unknown) => [value]),
	).toEqual([]);
	expect(info.permissionModel.type).toBe("rolesEnforced");
	expect(info.ontologyAdminConfig.suggestProjectsPermissionModel).toBe(false);
	const settings = await request(ontology, "/organization/getSettings/user");
	expect(settings.usage.usageEnabled).toBe(false);
});

test("object type datasources map property rids to actual dataset columns", async () => {
	const { objectTypes } = await request(
		ontology,
		"/ontology/ontology/bulkLoadEntities",
		{ objectTypes: [{ identifier: { objectTypeId: "flights" } }] },
	);
	expect(objectTypes).toHaveLength(1);
	const entry = objectTypes[0];
	const [backing, derived] = entry.datasources;
	const source = backing.datasource.dataset;
	const columns = (schemaOf(source.datasetRid)?.fields ?? []).map(
		(field) => field.name,
	);
	expect(Object.values(source.propertyMapping).sort()).toEqual(columns.sort());
	for (const rid of Object.keys(source.propertyMapping))
		expect(entry.objectType.propertyTypes[rid]).toBeDefined();
	const names = derivedFields("flights").map((field) => field.name);
	expect(names.length).toBeGreaterThan(0);
	const direct = derived.datasource.direct;
	expect(
		Object.values(direct.propertyMapping).map(
			(mapping) => (mapping as { column: string }).column,
		),
	).toEqual([entry.objectType.primaryKeys[0].split(".").pop(), ...names]);
	expect(direct.propertySecurityGroups.groups[0].properties.sort()).toEqual(
		Object.keys(entry.objectType.propertyTypes).sort(),
	);
	expect(entry.entityMetadata.editsResolutionStrategies.strategies).toEqual({});
	expect(entry.entityMetadata.targetStorageBackend.type).toBe(
		"objectStorageV2",
	);
	expect(
		Object.keys(entry.entityMetadata.entityConfig.objectDbTypeConfigs),
	).toEqual(["highbury"]);
	expect(entry.objectType.displayMetadata.pluralDisplayName).toBe("Flights");
});

test("entity and ontology histories have iterable pages and terminate pagination", async () => {
	const entity = await request(
		ontology,
		"/ontology/v2/modification/history/entity",
	);
	expect(entity.entityModificationPageItems).toEqual([]);
	expect(entity.entityMetadataModificationPageItems).toEqual([]);
	expect(entity.nextPageToken).toBeNull();
	const history = await request(
		ontology,
		"/ontology/v2/ri.ontology.main.ontology.fossantir/modification/history",
	);
	expect(Array.isArray(history.modificationPageItems)).toBe(true);
});

test("property editor usage includes the edited property collection", async () => {
	const rid = "ri.phonograph2-objects.main.table.flights";
	const usage = await request(
		phonograph,
		"/registry/bulk/tables/usageMetadata",
		[rid],
	);
	expect(usage[rid].editedProperties.includes("flight_id")).toBe(false);
	expect(usage[rid].editCount).toBe(0);
	expect(usage[rid].rowCount).toBe(3);
	const objects = await request(
		phonograph,
		"/objects/registry/bulk/objectTypes/usageMetadata",
		["flights"],
	);
	expect(objects.flights.editedProperties.includes("flight_id")).toBe(false);
	expect(objects.flights.editCount).toBe(0);
});

test("action type lookups retain both response contracts and request forms", async () => {
	const rid = "ri.ontology.main.object-type.flights";
	for (const payload of [
		{ objectTypeRids: [rid] },
		{ objectTypeVersions: { [rid]: "latest" } },
		{ objectTypeBranches: { [rid]: "main" } },
	]) {
		const result = await request(
			ontology,
			"/ontology/ontology/actionTypesForObjectTypes",
			payload,
			"PUT",
		);
		expect(Object.keys(result.actionTypes)).toEqual([rid]);
		expect(Object.keys(result.actionTypeRidsByObjectTypeRid)).toEqual([rid]);
		expect(result.actionTypeRidsByObjectTypeRid[rid]).toHaveLength(
			result.actionTypes[rid].length,
		);
	}
});

test("experimental getObjectDbs answers with no object databases", async () => {
	const { objectDbs } = await request(ontology, "/experimental/getObjectDbs", {
		ontologyRid: "ri.ontology.main.ontology.fossantir",
	});
	expect(objectDbs).toEqual([]);
});
