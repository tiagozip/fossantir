import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import rowLevelPolicyServiceApi from "../services/row-level-policy-service-api";
import scheduler from "../services/scheduler";
import secureDevelopmentSpaceManagerApi from "../services/secure-development-space-manager-api";
import seed from "../services/seed";
import shareLinkService from "../services/share-link-service";
import sitesService from "../services/sites-service";
import slate from "../services/slate";
import sohoService from "../services/soho-service";
import solutionDesign from "../services/solution-design";
import compass from "../services/compass";
import graphqlGateway from "../services/graphql-gateway";

const cases = [
	{
		service: rowLevelPolicyServiceApi,
		path: "/row-level-policy-service/api/groups",
		method: "GET",
		returnsOnly404: false,
	},
	{
		service: scheduler,
		path: "/scheduler/api/scheduler/get-schedules",
		method: "POST",
		returnsOnly404: false,
	},
	{
		service: seed,
		path: "/fossantir/api/seed/status",
		method: "GET",
		returnsOnly404: false,
	},
	{
		service: shareLinkService,
		path: "/shares/api/shares/links",
		method: "GET",
		returnsOnly404: false,
	},
	{
		service: sitesService,
		path: "/sites-service/api/sites",
		method: "GET",
		returnsOnly404: false,
	},
	{
		service: slate,
		path: "/slate/api/health",
		method: "GET",
		returnsOnly404: false,
	},
	{
		service: sohoService,
		path: "/soho-service/api",
		method: "GET",
		returnsOnly404: true,
	},
	{
		service: solutionDesign,
		path: "/solution-design/api/patterns",
		method: "GET",
		returnsOnly404: false,
	},
];

for (const { service, path, method, returnsOnly404 } of cases) {
	test(`${service.name} default export is defined`, () => {
		expect(service).toBeDefined();
	});

	const smoke = returnsOnly404 ? test.failing : test;
	smoke(
		`${method} ${path} returns a 200 JSON object${returnsOnly404 ? " (currently returns only 404)" : ""}`,
		async () => {
			const url = new URL(`http://localhost${path}`);
			const ctx: Ctx = {
				path,
				url,
				method,
				req: new Request(url, { method }),
				body: async () => ({}),
			};
			try {
				const res = await service.handle(ctx);
				expect(res).toBeDefined();
				if (!res) return;
				const data = await res.json();
				expect(data).not.toBeNull();
				expect(typeof data).toBe("object");
				expect(res.status).toBe(200);
			} catch (error) {
				throw new Error(`${method} ${path} smoke test failed`, {
					cause: error,
				});
			}
		},
	);
}

const callRowLevelPolicy = async (
	method: string,
	path: string,
	payload?: Record<string, unknown>,
) => {
	const url = new URL(`http://localhost${path}`);
	const res = await rowLevelPolicyServiceApi.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, {
			method,
			body: payload ? JSON.stringify(payload) : undefined,
		}),
		body: async () => payload ?? {},
	});
	expect(res).toBeDefined();
	return res as Response;
};

test("row-level-policy serves restricted-view metadata, schema, and granular permissions", async () => {
	const rid = "ri.gps.main.restricted-view.00000000-0000-4000-8000-000000000001";
	const metadataRes = await callRowLevelPolicy(
		"GET",
		`/row-level-policy-service/api/restricted-view/views/${encodeURIComponent(rid)}/metadata`,
	);
	expect(metadataRes.status).toBe(200);
	const metadata = await metadataRes.json();
	expect(metadata.restrictedViewRid).toBe(rid);
	expect(metadata.datasetRid).toBe("ri.foundry.main.dataset.flights");
	expect(metadata.policyVersion).toBe("latest");
	expect(metadata.latestCommittedRestrictedViewTransaction).toBe(
		"ri.foundry-catalog.main.transaction.flights-1",
	);

	const schemaRes = await callRowLevelPolicy(
		"GET",
		`/row-level-policy-service/api/restricted-view/views/${encodeURIComponent(rid)}/schema?restrictedViewTransactionRid=${encodeURIComponent(metadata.latestCommittedRestrictedViewTransaction)}`,
	);
	expect(schemaRes.status).toBe(200);
	const schema = await schemaRes.json();
	expect(schema.fieldSchemaList.map((field: { name: string }) => field.name)).toContain("flight_id");

	const resource = `/row-level-policy-service/api/granular-permissions/resources/${encodeURIComponent(rid)}`;
	const initial = await callRowLevelPolicy("GET", resource);
	expect(initial.status).toBe(200);
	expect(await initial.json()).toBeNull();

	const policy = { condition: { type: "true", true: {} }, fieldMappings: [] };
	try {
		const written = await callRowLevelPolicy("POST", `${resource}/operations/gps%3Aview`, policy);
		expect(written.status).toBe(200);
		expect(await written.json()).toEqual(policy);

		const versionRes = await callRowLevelPolicy("GET", resource);
		expect(versionRes.status).toBe(200);
		const version = await versionRes.json();
		expect(version).toMatch(/^[0-9a-f]{64}$/);

		const policyRes = await callRowLevelPolicy(
			"GET",
			`${resource}/versions/${version}/operations/gps%3Aview`,
		);
		expect(policyRes.status).toBe(200);
		expect(await policyRes.json()).toEqual(policy);
	} finally {
		expect((await callRowLevelPolicy("POST", `${resource}/clear`)).status).toBe(204);
	}
});

test("secure-development-space-manager returns Conjure 404s for the registered prefix", async () => {
	for (const { path, method } of [
		{ path: "/secure-development-space-manager/api", method: "GET" },
		{
			path: "/secure-development-space-manager/api/spaces/ri.unknown",
			method: "POST",
		},
	]) {
		const url = new URL(`http://localhost${path}`);
		const res = await secureDevelopmentSpaceManagerApi.handle({
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		});
		expect(res).toBeDefined();
		if (!res) return;
		expect(res.status).toBe(404);
		expect(await res.json()).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { service: "SecureDevelopmentSpaceManagerService", path, method },
		});
	}
});

test("secure-development-space-manager ignores requests outside the prefix", () => {
	const path = "/secure-development-space-manager";
	const url = new URL(`http://localhost${path}`);
	const res = secureDevelopmentSpaceManagerApi.handle({
		path,
		url,
		method: "GET",
		req: new Request(url),
		body: async () => ({}),
	});
	expect(res).toBeUndefined();
});

const callSolutionDesign = async (
	method: string,
	path: string,
	payload?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: payload ? { "content-type": "application/json" } : undefined,
		body: payload ? JSON.stringify(payload) : undefined,
	});
	const res = await solutionDesign.handle({
		path,
		url,
		method,
		req,
		body: async () => (payload ?? {}) as Record<string, unknown>,
	});
	expect(res).toBeDefined();
	return res as Response;
};

test("solution-design seeds patterns, versioned diagrams, and Compass resources", async () => {
	const patternsRes = await callSolutionDesign(
		"GET",
		"/solution-design/api/patterns",
	);
	expect(patternsRes.status).toBe(200);
	const patternsBody = await patternsRes.json();
	expect(Array.isArray(patternsBody.values)).toBe(true);
	expect(patternsBody.values.length).toBeGreaterThanOrEqual(3);

	const firstPattern = patternsBody.values[0];
	expect(typeof firstPattern.rid).toBe("string");
	expect(Array.isArray(firstPattern.diagramMetadata.nodes)).toBe(true);
	expect(firstPattern.diagramMetadata.nodes.length).toBeGreaterThan(0);

	const singlePatternRes = await callSolutionDesign(
		"GET",
		`/solution-design/api/pattern/${encodeURIComponent(firstPattern.rid)}`,
	);
	expect(singlePatternRes.status).toBe(200);
	const singlePattern = await singlePatternRes.json();
	expect(singlePattern.rid).toBe(firstPattern.rid);

	const seededRid =
		"ri.solution-design.main.diagram.00000000-0000-4000-8000-000000000001";
	const diagramRes = await callSolutionDesign(
		"GET",
		`/solution-design/api/diagram/${encodeURIComponent(seededRid)}`,
	);
	expect(diagramRes.status).toBe(200);
	const diagramData = await diagramRes.json();
	expect(diagramData.diagram.rid).toBe(seededRid);
	expect(diagramData.versionMetadata.version).toBe(2);
	expect(diagramData.diagram.diagramMetadata.nodes.length).toBeGreaterThan(0);
	expect(diagramData.diagram.diagramMetadata.edges.length).toBeGreaterThan(0);

	const versionsRes = await callSolutionDesign(
		"GET",
		`/solution-design/api/diagram/${encodeURIComponent(seededRid)}/versions`,
	);
	expect(versionsRes.status).toBe(200);
	const versionsList = await versionsRes.json();
	expect(versionsList.map((v: { version: number }) => v.version)).toEqual([
		2, 1,
	]);

	const v1Res = await callSolutionDesign(
		"GET",
		`/solution-design/api/diagram/${encodeURIComponent(seededRid)}/1`,
	);
	expect(v1Res.status).toBe(200);
	const v1Data = await v1Res.json();
	expect(v1Data.versionMetadata.version).toBe(1);

	const compassUrl = new URL(
		`http://localhost/compass/api/resources/${encodeURIComponent(seededRid)}`,
	);
	const compassRes = await compass.handle({
		path: compassUrl.pathname,
		url: compassUrl,
		method: "GET",
		req: new Request(compassUrl),
		body: async () => ({}),
	});
	expect(compassRes?.status).toBe(200);
	const compassResource = await compassRes?.json();
	expect(compassResource.rid).toBe(seededRid);
	expect(compassResource.name).toBe(
		"Enterprise Ontology & Alerting Architecture",
	);

	const gqlUrl = new URL("http://localhost/graphql-gateway/api");
	const gqlPayload = {
		query:
			"query SplashTableQuery($resourceTypes: [ResourceType!]!) { recents(filter: { types: [RESOURCE], resourceTypes: $resourceTypes }, limit: 100) { viewedAt recent { __typename ... on ResourceMetadata { rid name openUrl type { service type name } } } } }",
		variables: { resourceTypes: ["SOLUTION_DESIGN_DIAGRAM"] },
	};
	const gqlRes = await graphqlGateway.handle({
		path: "/graphql-gateway/api",
		url: gqlUrl,
		method: "POST",
		req: new Request(gqlUrl, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(gqlPayload),
		}),
		body: async () => gqlPayload,
	});
	expect(gqlRes?.status).toBe(200);
	const gqlText = (await gqlRes?.text()) ?? "";
	const dataLine = gqlText
		.split("\n")
		.find((line) => line.startsWith("data:"));
	expect(dataLine).toBeDefined();
	const gqlData = JSON.parse((dataLine ?? "").slice(5));
	const recents = gqlData.data.recents;
	expect(
		recents.some(
			(item: {
				recent: {
					rid: string;
					openUrl: string;
					type: { service: string; type: string };
				};
			}) =>
				item.recent.rid === seededRid &&
				item.recent.type.service === "solution-design" &&
				item.recent.type.type === "diagram" &&
				item.recent.openUrl === `/workspace/solution-design/${seededRid}`,
		),
	).toBe(true);
});

test("solution-design create, update, workstate, and Compass rename sync", async () => {
	const createRes = await callSolutionDesign(
		"POST",
		"/solution-design/api/diagram/create",
		{
			compassParentRid: "ri.compass.main.folder.home",
			diagramMetadata: {
				name: "Test Architecture Diagram",
				description: "Created in unit test",
				tags: ["test"],
				backgroundColor: null,
				diagramSettings: {
					edgeValidity: true,
					edgeLabels: true,
					edgeFlowAnimation: true,
					showIconsOnly: false,
					minimap: true,
					turnOnAipArchitect: false,
					enableLlmGeneration: false,
					darkMode: false,
				},
				nodes: [],
				edges: [],
			},
		},
	);
	expect(createRes.status).toBe(200);
	const created = await createRes.json();
	expect(typeof created.createdDiagramRid).toBe("string");
	const rid = created.createdDiagramRid as string;

	const updateRes = await callSolutionDesign(
		"POST",
		"/solution-design/api/diagram/update",
		{
			diagram: {
				rid,
				diagramMetadata: {
					name: "Updated Architecture Diagram",
					description: "Updated in v2",
					tags: ["test"],
					backgroundColor: null,
					diagramSettings: {},
					nodes: [],
					edges: [],
				},
			},
		},
	);
	expect(updateRes.status).toBe(200);
	const updated = await updateRes.json();
	expect(updated.newDiagramVersion).toBe(2);

	const wsPost = await callSolutionDesign(
		"POST",
		`/solution-design/api/diagram-workstate/${encodeURIComponent(rid)}`,
		{
			workstateDiagram: {
				rid,
				diagramMetadata: {
					name: "Autosaved Draft Name",
					description: "Draft",
					tags: [],
					backgroundColor: null,
					diagramSettings: {},
					nodes: [],
					edges: [],
				},
			},
			baseVersion: 2,
		},
	);
	expect(wsPost.status).toBe(200);

	const wsGet = await callSolutionDesign(
		"GET",
		`/solution-design/api/diagram-workstate/${encodeURIComponent(rid)}`,
	);
	expect(wsGet.status).toBe(200);
	const wsData = await wsGet.json();
	expect(wsData.baseVersion).toBe(2);
	expect(wsData.workstateDiagram.diagramMetadata.name).toBe(
		"Autosaved Draft Name",
	);

	const wsDel = await callSolutionDesign(
		"DELETE",
		`/solution-design/api/diagram-workstate/${encodeURIComponent(rid)}`,
	);
	expect(wsDel.status).toBe(204);

	const renameUrl = new URL(
		`http://localhost/compass/api/resources/${encodeURIComponent(rid)}/name`,
	);
	const renameRes = await compass.handle({
		path: renameUrl.pathname,
		url: renameUrl,
		method: "POST",
		req: new Request(renameUrl, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "Renamed Via Compass Header" }),
		}),
		body: async () => ({ name: "Renamed Via Compass Header" }),
	});
	expect(renameRes?.status).toBe(200);

	const afterRenameRes = await callSolutionDesign(
		"GET",
		`/solution-design/api/diagram/${encodeURIComponent(rid)}`,
	);
	const afterRename = await afterRenameRes.json();
	expect(afterRename.diagram.diagramMetadata.name).toBe(
		"Renamed Via Compass Header",
	);
});
