import { describe, expect, test } from "bun:test";
import monocleSearch from "../services/monocle-search";

const postJson = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	const res = await monocleSearch.handle({
		path: url.pathname,
		method: "POST",
		url,
		req,
		body: async () => body ?? {},
	});
	expect(res).toBeDefined();
	return { status: res?.status, data: await res?.json() };
};

describe("CompassSearchService", () => {
	test("searchV2 returns resourceRidSearchResult for RIDS fetchFields", async () => {
		const { status, data } = await postJson(
			"/foundry-search/api/compass/v2/search",
			{
				fetchFields: "RIDS",
				limit: 50,
				query: {
					filter: {
						and: [
							{ trashStatus: "NOT_TRASHED", type: "trashStatus" },
							{ isProject: true, type: "isProject" },
						],
						type: "and",
					},
				},
			},
		);
		expect(status).toBe(200);
		expect(data.results.type).toBe("resourceRidSearchResult");
		expect(Array.isArray(data.results.resourceRidSearchResult)).toBe(true);
		expect(data.results.resourceRidSearchResult.length).toBeGreaterThan(0);
		expect(data.results.resourceRidSearchResult[0].resourceRid).toContain(
			"ri.compass.main.folder.",
		);
	});

	test("searchV2 returns searchResults when fetchFields is ALL", async () => {
		const { status, data } = await postJson(
			"/foundry-search/api/compass/v2/search",
			{
				fetchFields: "ALL",
				limit: 10,
				query: {
					textQuery: { text: "flights", resourceTypes: ["FILE"] },
				},
			},
		);
		expect(status).toBe(200);
		expect(data.results.type).toBe("searchResults");
		expect(data.results.searchResults.length).toBeGreaterThan(0);
		expect(data.results.searchResults[0].result.resource.name).toBe("flights");
		expect(data.results.searchResults[0].highlights.name).toEqual(["flights"]);
	});

	test("searchAndGetRids returns matching resourceRids and highlights", async () => {
		const { status, data } = await postJson(
			"/foundry-search/api/compass/v2/search-and-get-rids",
			{
				limit: 10,
				query: {
					textQuery: { text: "airports" },
					filter: { hasSchema: true, type: "hasSchema" },
				},
			},
		);
		expect(status).toBe(200);
		expect(Array.isArray(data.results)).toBe(true);
		expect(
			data.results.some((r: { resourceRid: string }) =>
				r.resourceRid.includes("dataset.airports"),
			),
		).toBe(true);
	});

	test("aggregateByField, getProjectsByNamespace, and listResourcesWithPathPrefix return populated results", async () => {
		const agg = await postJson(
			"/foundry-search/api/compass/v0/aggregate-field",
			{
				aggregateFields: ["RESOURCE_TYPE_FIELD"],
				searchQuery: { filter: { inTrash: false, type: "inTrash" } },
			},
		);
		expect(agg.status).toBe(200);
		expect(agg.data[0].aggregateField).toBe("RESOURCE_TYPE_FIELD");
		expect(agg.data[0].statistics["foundry dataset"]).toBeGreaterThan(0);

		const projects = await postJson(
			"/foundry-search/api/compass/v0/get-projects-by-namespace",
			{
				namespaceRids: [
					"ri.compass.main.folder.00000000-0000-0000-0000-000000000000",
				],
			},
		);
		expect(projects.status).toBe(200);
		expect(
			projects.data.projectsByNamespace[
				"ri.compass.main.folder.00000000-0000-0000-0000-000000000000"
			].length,
		).toBeGreaterThan(0);

		const prefixRes = await postJson(
			"/foundry-search/api/compass/v0/list-resources-with-path-prefix",
			{ pathPrefix: "/Home" },
		);
		expect(prefixRes.status).toBe(200);
		expect(prefixRes.data.rids.length).toBeGreaterThan(0);
	});

	test("compass facets count resource types and filters within the query", async () => {
		const dataset = { type: "resourceType", resourceType: { type: "equals", equals: "dataset" } };
		const project = { type: "isProject", isProject: true };
		const searchQuery = { filter: { type: "inRids", inRids: ["ri.foundry.main.dataset.flights", "ri.compass.main.folder.proj-demo"] } };
		const typesPath = "/foundry-search/api/compass/v0/aggregate-resource-type";
		const filtersPath = "/foundry-search/api/compass/v0/aggregate-filters";
		const types = await postJson(typesPath, { searchQuery });
		expect(types.status).toBe(200);
		expect(types.data.statistics).toEqual({ "foundry dataset": 1, "compass folder": 1 });
		const counts = await postJson(filtersPath, { searchQuery, filters: { dataset, project } });
		expect(counts.status).toBe(200);
		expect(counts.data.statistics).toEqual({ dataset: 1, project: 1 });
		const emptyQuery = { text: "no-resource-matches-this-facet-query" };
		expect((await postJson(typesPath, { searchQuery: emptyQuery })).data.statistics).toEqual({});
		expect((await postJson(filtersPath, { searchQuery: emptyQuery, filters: { dataset, project } })).data.statistics).toEqual({ dataset: 0, project: 0 });
	});

	test("compass v0 search indexes resources with indexedResource and highlights", async () => {
		const { status, data } = await postJson(
			"/foundry-search/api/compass/v0/search",
			{
				limit: 10,
				query: {
					textQuery: { text: "flights" },
				},
			},
		);
		expect(status).toBe(200);
		expect(Array.isArray(data.result)).toBe(true);
		expect(data.result.length).toBeGreaterThan(0);
		expect(data.result[0].indexedResource.resource.name).toBe("flights");
		expect(data.result[0].highlights.name).toEqual(["flights"]);
		expect(data.totalHits).toBeGreaterThan(0);
	});
});

describe("QuiverSearchService", () => {
	test("quiver v0 search indexes quiver artifacts and filters by type and input/output", async () => {
		const quiverSvc = (await import("../services/quiver")).default;
		const createRes = await quiverSvc.handle({
			path: "/quiver/api/artifacts/v1",
			method: "POST",
			url: new URL("http://localhost/quiver/api/artifacts/v1"),
			req: new Request("http://localhost/quiver/api/artifacts/v1", {
				method: "POST",
			}),
			body: async () => ({
				name: "Flight Delays Dashboard",
				metadata: { type: "DASHBOARD" },
				parent: { folderRid: "ri.compass.main.folder.home" },
			}),
		});
		const created = (await createRes?.json()) as { id: string };
		await quiverSvc.handle({
			path: `/quiver/api/artifacts/v1/${created.id}/publish`,
			method: "POST",
			url: new URL(
				`http://localhost/quiver/api/artifacts/v1/${created.id}/publish`,
			),
			req: new Request(
				`http://localhost/quiver/api/artifacts/v1/${created.id}/publish`,
				{ method: "POST" },
			),
			body: async () => ({
				value: {
					type: "dashboardArtifactValue",
					dashboardArtifactValue: {
						value: {},
						signature: {
							documentation: "Embedded flight metrics",
							inputs: [
								{
									name: "flightObj",
									inputType: {
										type: "object",
										object: { objectTypeId: "flight" },
									},
								},
							],
							outputs: [],
						},
					},
				},
			}),
		});

		const { status, data } = await postJson(
			"/foundry-search/api/quiver/v0/search",
			{
				body: {
					text: "Flight Delays",
					type: "DASHBOARD",
					inputType: { objectTypeId: "flight" },
				},
				limit: 25,
			},
		);
		expect(status).toBe(200);
		expect(Array.isArray(data.result)).toBe(true);
		const hit = data.result.find(
			(item: { indexedArtifact: { artifactRid: string } }) =>
				item.indexedArtifact.artifactRid === created.id,
		);
		expect(hit).toBeDefined();
		expect(hit.indexedArtifact.name).toBe("Flight Delays Dashboard");
		expect(hit.indexedArtifact.version).toBe("1");
		expect(hit.indexedArtifact.inputs[0].objectTypeId).toBe("flight");
	});
});

describe("Monocle, TypeRegistry, PublicDocs, and Ontology search", () => {
	test("MonocleSearchService.search returns folder locations for path autocomplete and schema columns for datasets", async () => {
		const folders = await postJson("/foundry-search/api/monocle/v0/search", {
			clause: {
				and: [
					{
						resourceType: { equals: "folder", type: "equals" },
						type: "resourceType",
					},
					{
						service: { equals: "compass", type: "equals" },
						type: "service",
					},
				],
				type: "and",
			},
			limit: 5000,
			fetchSchema: false,
		});
		expect(folders.status).toBe(200);
		expect(folders.data.hits.length).toBeGreaterThan(0);
		expect(folders.data.hits[0].location).toContain("/");

		const datasets = await postJson("/foundry-search/api/monocle/v0/search", {
			clause: {
				columns: { contains: "origin", type: "contains" },
				type: "columns",
			},
			limit: 100,
			fetchSchema: true,
		});
		expect(datasets.status).toBe(200);
		expect(datasets.data.hits.length).toBeGreaterThan(0);
		expect(
			datasets.data.hits[0].columns.master.some(
				(c: { name: string }) => c.name === "origin",
			),
		).toBe(true);
	});

	test("TypeRegistrySearchService.searchValueTypes filters value types by apiName", async () => {
		const { status, data } = await postJson(
			"/foundry-search/api/type-registry/v0/search/value-types",
			{
				clause: {
					or: [
						{
							valueTypeApiName: { exact: "string", type: "exact" },
							type: "valueTypeApiName",
						},
					],
					type: "or",
				},
				pageSizeLimit: 300,
			},
		);
		expect(status).toBe(200);
		expect(data.valueTypes.length).toBe(1);
		expect(data.valueTypes[0].indexedValueType.apiName).toBe("string");
	});

	test("PublicDocsSearchService.hybridSearch and Ontology search return results", async () => {
		const docs = await postJson(
			"/foundry-search/api/publicdocs/v0/hybrid-search",
			{
				query: "quiver",
				limit: 10,
			},
		);
		expect(docs.status).toBe(200);
		expect(docs.data.results.length).toBeGreaterThan(0);

		const ots = await postJson(
			"/foundry-search/api/ontology/v2/search/objectTypes",
			{
				clause: {
					displayName: { contains: "flight", type: "contains" },
					type: "displayName",
				},
			},
		);
		expect(ots.status).toBe(200);
		expect(ots.data.objectTypes.length).toBeGreaterThan(0);

		const titleSearch = await postJson(
			"/foundry-search/api/ontology/v1/search/titleInCombinedEntityType",
			{
				searchText: "flight",
			},
		);
		expect(titleSearch.status).toBe(200);
		expect(titleSearch.data.entities.length).toBeGreaterThan(0);
	});

	test("NotepadSearchService and MediaSearchService return stubbed results", async () => {
		const features = await postJson("/foundry-search/api/check-features", {});
		expect(features.status).toBe(200);
		expect(features.data.result).toContain("SEMANTIC_SEARCH");

		const notepadSearch = await postJson(
			"/foundry-search/api/notepad/v0/search",
			{},
		);
		expect(notepadSearch.status).toBe(200);
		expect(notepadSearch.data.results).toBeDefined();

		const mediaSearch = await postJson(
			"/foundry-search/api/media/v0/documents/semantic-search",
			{},
		);
		expect(mediaSearch.status).toBe(200);
		expect(mediaSearch.data.results).toBeDefined();

		const searchArounds1 = await postJson(
			"/foundry-search/api/opus/search-arounds/v0/search",
			{},
		);
		expect(searchArounds1.status).toBe(200);
		expect(searchArounds1.data.result).toEqual([]);

		const searchArounds2 = await postJson(
			"/foundry-search/api/opus/search-arounds-v2/v0/search",
			{},
		);
		expect(searchArounds2.status).toBe(200);
		expect(searchArounds2.data.result).toEqual([]);
	});
});
