import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import objectSetService from "../services/object-set-service";
import objectsWriteback from "../services/objects-writeback";
import ontologyMetadata from "../services/ontology-metadata";
import phonograph2 from "../services/phonograph2";
import phonograph2Objects from "../services/phonograph2-objects";

const cases: {
	service: Service;
	method: string;
	path: string;
	status: number;
	keys: string[];
}[] = [
	{
		service: objectSetService,
		method: "PUT",
		path: "/object-set-service/api/objectSets/objects",
		status: 200,
		keys: ["data", "objectRids", "totalObjects", "nextPageToken"],
	},
	{
		service: objectSetService,
		method: "PUT",
		path: "/object-set-service/api/objectSets/objectTypes",
		status: 200,
		keys: ["objectTypes", "objectTypeRids"],
	},
	{
		service: objectSetService,
		method: "PUT",
		path: "/object-set-service/api/aggregate",
		status: 200,
		keys: ["result"],
	},
	{
		service: phonograph2Objects,
		method: "GET",
		path: "/phonograph2/api/objects/types/flights",
		status: 200,
		keys: ["id", "rid", "primaryKey", "datasetRid", "properties"],
	},
	{
		service: phonograph2Objects,
		method: "GET",
		path: "/phonograph2/api/objects/types/flights/objects",
		status: 200,
		keys: ["objects", "nextPageToken", "totalObjects"],
	},
	{
		service: phonograph2Objects,
		method: "GET",
		path: "/phonograph2/api/objects/types/flights/objects/1",
		status: 200,
		keys: ["objectRid", "objectTypeId", "primaryKey", "properties"],
	},
	{
		service: objectsWriteback,
		method: "POST",
		path: "/actions/api/actions/types/load/all",
		status: 200,
		keys: ["actionTypes", "actionTypeList", "nextPageToken"],
	},
	{
		service: objectsWriteback,
		method: "POST",
		path: "/actions/api/actions/validate",
		status: 200,
		keys: ["type", "invalidResponse"],
	},
	{
		service: objectsWriteback,
		method: "POST",
		path: "/actions/api/actions",
		status: 404,
		keys: ["errorCode", "errorName", "errorInstanceId", "parameters"],
	},
	{
		service: ontologyMetadata,
		method: "POST",
		path: "/ontology-metadata/api/ontology/ontology/ontologies/load/all",
		status: 200,
		keys: ["ontologies"],
	},
	{
		service: ontologyMetadata,
		method: "POST",
		path: "/ontology-metadata/api/ontology/ontology/load/all",
		status: 200,
		keys: ["ontologyRid", "objectTypes", "linkTypes", "actionTypes"],
	},
	{
		service: ontologyMetadata,
		method: "POST",
		path: "/ontology-metadata/api/ontology/ontology/bulkLoadEntities",
		status: 200,
		keys: ["objectTypes", "linkTypes", "sharedPropertyTypes", "interfaceTypes"],
	},
	{
		service: phonograph2,
		method: "GET",
		path: "/phonograph2/api/objects/registry/objectTypes/flights",
		status: 200,
		keys: ["objectTypeId", "tableRid", "datasetRid", "currentIndexMetadata"],
	},
	{
		service: phonograph2,
		method: "GET",
		path: "/phonograph2/api/registry/tables/ri.phonograph2-objects.main.table.flights",
		status: 200,
		keys: ["tableRid", "datasetRid", "status", "currentIndexMetadata"],
	},
	{
		service: phonograph2,
		method: "GET",
		path: "/phonograph2/api/storage/load/objectTypes/flights",
		status: 200,
		keys: ["objects", "nextPageToken"],
	},
];

for (const { service, method, path, status, keys } of cases) {
	test(`${service.name} ${method} ${path}`, async () => {
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		const response = await service.handle(ctx);
		expect(response).toBeInstanceOf(Response);
		if (!response) throw new Error(`unhandled route: ${method} ${path}`);
		expect(response.status).toBe(status);
		const data = await response.json();
		if (path === "/actions/api/actions/validate") {
			expect(data.type).toBe("invalidResponse");
			expect(data.invalidResponse).toEqual({
				parameterResults: {},
				sectionResults: {},
				securityRequirementsResults: {},
				results: {},
				invalidDependencies: [],
			});
		}
		expect(data).not.toBeNull();
		expect(typeof data).toBe("object");
		expect(Array.isArray(data)).toBe(false);
		for (const key of keys) {
			expect(Object.hasOwn(data, key)).toBe(true);
		}
	});
}
