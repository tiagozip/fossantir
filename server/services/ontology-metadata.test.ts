import { describe, expect, test } from "bun:test";
import type { Service } from "../router";
import approvals from "./approvals";
import compass from "./compass";
import catalog from "./foundry-catalog";
import metadata from "./foundry-metadata";
import graphqlGateway from "./graphql-gateway";
import formatting from "./ontology-formatting";
import ontology from "./ontology-metadata";

const request = async (
	service: Service,
	path: string,
	method: string,
	input: unknown = {},
) => {
	const url = new URL(`http://localhost:5344${service.prefix}${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => input,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

describe("ontology editor loading contracts", () => {
	test("loads the system version and organization settings", async () => {
		const result = await request(ontology, "/ontology/v2/load/all", "POST");
		const details = result.ontologies["ri.ontology.main.ontology.fossantir"];
		expect(details.currentSystemOntologyVersion).toBe(
			details.currentOntologyVersion,
		);
		expect(details.externalMappingConfigurations).toEqual([]);
		expect(details.permissionModel.type).toBe("rolesEnforced");
		expect(details.ontologyAdminConfig.suggestProjectsPermissionModel).toBe(
			false,
		);
		const settings = await request(
			ontology,
			"/organization/getSettings/user",
			"POST",
		);
		expect(settings.usage.usageEnabled).toBe(false);
	});

	test("returns the nested summary counters used by the discover page", async () => {
		const summary = await request(
			ontology,
			"/ontology/ontology/load/ri.ontology.main.ontology.fossantir/summary",
			"POST",
		);
		expect(summary.objectTypes.visibleObjectTypes).toBe(
			summary.objectTypeCount,
		);
		expect(summary.objectTypes.visibleObjectTypes).toBeGreaterThan(0);
		expect(summary.linkTypes.visibleEntities).toBe(summary.linkTypeCount);
		expect(summary.actionTypes.visibleEntities).toBeGreaterThan(0);
		for (const key of ["sharedProperties", "interfaces", "typeGroups"])
			expect(summary[key].visibleEntities).toBeGreaterThanOrEqual(0);
	});

	test("resolves nested schema keys without changing the response key", async () => {
		const datasetAndBranchId = {
			datasetRid: "ri.foundry.main.dataset.flights",
			branchId: "master",
		};
		const transactions = await request(
			catalog,
			"/catalog/batch/latest-transactions2",
			"POST",
			[datasetAndBranchId],
		);
		expect(transactions.entries[0].key).toEqual(datasetAndBranchId);
		const key = {
			datasetAndBranchId,
			endTransactionRid: transactions.entries[0].value.rid,
		};
		const schemas = await request(metadata, "/schemas/batch/schemas", "POST", [
			key,
		]);
		expect(schemas.entries[0].key).toEqual(key);
		expect(
			schemas.entries[0].value.schema.fieldSchemaList.map(
				(field: { name: string }) => field.name,
			),
		).toEqual(["flight_id", "origin", "dest", "delay_min", "date"]);
		const flat = await request(metadata, "/schemas/batch/schemas", "POST", [
			datasetAndBranchId,
		]);
		expect(flat.entries[0].value.schema).toEqual(
			schemas.entries[0].value.schema,
		);
	});

	test("provides the decorations required by ontology resource labels", async () => {
		const rid = "ri.foundry.main.dataset.flights";
		const result = await request(compass, "/batch/resources", "POST", [rid]);
		expect(result[rid].alias).toBe("");
		expect(result[rid].namedCollections).toEqual([]);
		expect(result[rid].inTrash).toBe(false);
		expect(result[rid].path).toContain("flights");
	});

	test("loads ontology branches and search pages without stubs", async () => {
		const branch = await request(
			ontology,
			"/ontology/branch/load/ri.ontology.main.branch.fossantir-master",
			"POST",
		);
		expect(branch.ontologyRid).toBe("ri.ontology.main.ontology.fossantir");
		expect(branch.currentOntologyVersion).toContain("fossantir-");
		const objectTypes = await request(
			ontology,
			"/ontology/search/v0/searchObjectTypes",
			"POST",
			{ clause: { type: "text", text: "flight" } },
		);
		expect(objectTypes.totalResults).toBeGreaterThan(0);
		const actions = await request(
			ontology,
			"/ontology/search/v0/searchActionTypes",
			"POST",
		);
		expect(actions.totalResults).toBeGreaterThan(0);
		for (const route of [
			"searchLinkTypes",
			"searchSharedPropertyTypes",
			"searchInterfaceTypes",
			"searchTypeGroups",
		]) {
			const result = await request(
				ontology,
				`/ontology/search/v0/${route}`,
				"POST",
			);
			expect(result.totalResults).toBeGreaterThanOrEqual(0);
			expect(result.nextPageToken).toBeNull();
		}
	});

	test("creating a branch links an approvals task reachable through graphql", async () => {
		const created = await request(
			ontology,
			"/ontology/branch/ri.ontology.main.ontology.fossantir/createBranch",
			"POST",
			{ displayName: "Proposal under test", description: "test" },
		);
		const branchRid = created.ontologyBranchRid;
		expect(branchRid).toContain("ri.ontology.main.branch.");

		const gql = async (query: string, variables: unknown) => {
			const url = new URL("http://localhost/graphql-gateway/api/bulk");
			const response = await graphqlGateway.handle({
				url,
				path: url.pathname,
				method: "POST",
				req: new Request(url, { method: "POST" }),
				body: async () => ({ query, variables }),
			} as never);
			const text = (await response?.text()) ?? "";
			return JSON.parse(text.trim().replace(/^data:/, "")).data;
		};

		const branchDetails = await gql(
			"query Q($rid: RID!) { ontologyBranch(rid: $rid) { changeProposal { rid } globalBranch { rid } } }",
			{ rid: branchRid },
		);
		const taskRid = branchDetails.ontologyBranch.changeProposal.rid;
		expect(taskRid).toContain("ri.approvals.main.task-request.");

		const proposalDetails = await gql(
			"query Q($rid: RID!) { approvalRequest(rid: $rid) { ... on OntologyChangeProposal { branch { rid } } } }",
			{ rid: taskRid },
		);
		expect(proposalDetails.approvalRequest.branch.rid).toBe(branchRid);

		const loaded = await request(
			ontology,
			`/ontology/approvals/experimental/ontology/ri.ontology.main.ontology.fossantir/loadBranchWithProposal`,
			"POST",
			{ ontologyBranchRid: branchRid },
		);
		expect(loaded.ontologyBranchWithProposal.branch.rid).toBe(branchRid);
		expect(
			loaded.ontologyBranchWithProposal.ontologyBranchModificationData
				.contributors[0],
		).toContain("ri.multipass..user.");
		expect(loaded.ontologyBranchWithProposal.attribution.author).not.toContain(
			"ri.",
		);

		const taskRequest = await request(
			approvals,
			`/task-requests/${taskRid}`,
			"GET",
		);
		expect(taskRequest.subtasks[0].id).toBe("dummy");
	});

	test("returns link datasources and object action associations", async () => {
		const objectRid = "ri.ontology.main.object-type.flights";
		const datasources = await request(
			ontology,
			"/ontology/ontology/load/datasources",
			"POST",
			{ objectTypes: { [objectRid]: { type: "ontologyBranch", ontologyBranch: {} } } },
		);
		expect(datasources.objectTypes[objectRid][0].datasource.type).toBe(
			"dataset",
		);
		const links = await request(
			ontology,
			"/ontology/linkTypesForObjectTypes",
			"POST",
			{ objectTypeVersions: { [objectRid]: "current" } },
		);
		expect(links.linkTypes[objectRid].length).toBeGreaterThan(0);
		const actions = await request(
			ontology,
			"/ontology/ontology/actionTypesForObjectType",
			"PUT",
			{ objectType: objectRid },
		);
		expect(actions.actionTypes.length).toBeGreaterThan(0);
	});

	test("persists object, shared-property, interface and type-group modifications", async () => {
		const result = await request(
			ontology,
			"/ontology/v2/modify?ontologyRid=ri.ontology.main.ontology.fossantir",
			"POST",
			{
				objectTypes: {
					tmp_aircraft: {
						type: "create",
						create: {
							objectType: {
								apiName: "aircraft",
								displayMetadata: { displayName: "Aircraft" },
								primaryKeys: ["ri.ontology.main.property.aircraft.tail"],
								titlePropertyTypeRid: "ri.ontology.main.property.aircraft.tail",
								propertyTypes: {
									"ri.ontology.main.property.aircraft.tail": {
										apiName: "tail",
										type: { type: "string", string: {} },
									},
								},
							},
						},
					},
				},
				sharedPropertyTypes: {
					tmp_tail: {
						type: "create",
						create: { sharedPropertyType: { apiName: "tail", displayMetadata: { displayName: "Tail" } } },
					},
				},
				interfaceTypes: {
					tmp_asset: {
						type: "create",
						create: { interfaceType: { apiName: "asset", displayMetadata: { displayName: "Asset" } } },
					},
				},
				typeGroups: {
					tmp_group: {
						type: "create",
						create: { typeGroup: { apiName: "fleet", displayMetadata: { displayName: "Fleet" } } },
					},
				},
			},
		);
		expect(result.createdObjectTypes.tmp_aircraft).toBe(
			"ri.ontology.main.object-type.aircraft",
		);
		expect(result.createdSharedPropertyTypes.tmp_tail).toContain("tail");
		expect(result.createdInterfaceTypes.tmp_asset).toContain("asset");
		expect(result.createdTypeGroups.tmp_group).toContain("fleet");
		const loaded = await request(
			ontology,
			"/ontology/ontology/bulkLoadEntities",
			"POST",
			{
				objectTypes: ["ri.ontology.main.object-type.aircraft"],
				sharedPropertyTypes: [result.createdSharedPropertyTypes.tmp_tail],
				interfaceTypes: [result.createdInterfaceTypes.tmp_asset],
				typeGroups: [result.createdTypeGroups.tmp_group],
			},
		);
		expect(loaded.objectTypes[0].objectType.apiName).toBe("aircraft");
		expect(loaded.sharedPropertyTypes[0].sharedPropertyType.apiName).toBe(
			"tail",
		);
		expect(loaded.interfaceTypes[0].interfaceType.apiName).toBe("asset");
		expect(loaded.typeGroups[0].typeGroup.apiName).toBe("fleet");
	});

	test("returns empty states for formatting rulesets, modification history, and schema migrations", async () => {
		const rulesets = await request(formatting, "/loadRuleSets", "POST");
		expect(rulesets.ruleSets).toEqual({});

		const entityHistory = await request(ontology, "/ontology/v2/modification/history/entity", "POST");
		expect(entityHistory.entityModificationPageItems).toEqual([]);
		expect(entityHistory.nextPageToken).toBeNull();

		const branchHistory = await request(ontology, "/ontology/v2/ri.ontology.main.branch.fossantir-master/modification/history", "POST");
		expect(branchHistory.modificationPageItems).toEqual([]);
		expect(branchHistory.nextPageToken).toBeNull();

		const statuses = await request(ontology, "/schemamigrations/load/interfacetype/objecttype/statuses", "PUT");
		expect(statuses.statuses).toEqual([]);

		const objectTypeMigrations = await request(ontology, "/schemamigrations/load/objecttype", "PUT");
		expect(objectTypeMigrations.statuses).toEqual([]);
	});
});
