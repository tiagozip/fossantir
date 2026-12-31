import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { connections, objectTypeDefs, schemaOf } from "../lib/store";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { startRun } from "../services/build2";
import gateway from "../services/graphql-gateway";
import hyperauto from "../services/hyperauto";
import magritteCoordinator from "../services/magritte-coordinator";

const base = "/hyperauto/api";
const createPath = "/hyperauto/api/integration";
const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await hyperauto.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const callMagritte = async (
	method: string,
	path: string,
	value: unknown = {},
) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await magritteCoordinator.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const graphql = async (query: string, variables: unknown, hash = "op") => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: { [hash]: query },
			requests: [{ hash, variables }],
		}),
	});
	if (!response) throw new Error("gateway did not handle the batch");
	return JSON.parse((await response.text()).trim().slice(5)).data;
};

test("creates a HyperAuto integration and materializes datasets, extracts, pipeline, and ontology", async () => {
	const createdRes = await call("POST", createPath.slice(base.length), {
		name: "SAP Order to Cash",
		parentFolderRid: "ri.compass.main.folder.root",
		configuration: {
			type: "v1",
			v1: {
				sources: [
					{
						type: "SAP_ERP",
						locator: {
							type: "sapSourceLocator",
							sapSourceLocator: {
								sourceRid: "ri.magritte.main.source.sap-erp",
								context: { type: "direct", direct: {} },
							},
						},
					},
				],
				inputTables: [
					{
						included: true,
						inputTable: {
							type: "sourceInputTable",
							sourceInputTable: {
								tableName: "KNA1",
								ingestionMethod: "SNAPSHOT",
							},
						},
					},
					{
						included: true,
						inputTable: {
							type: "sourceInputTable",
							sourceInputTable: {
								tableName: "VBAK",
								ingestionMethod: "SNAPSHOT",
							},
						},
					},
				],
				configurationOptions: {},
			},
		},
	});
	expect(createdRes.status).toBe(200);
	const created = await createdRes.json();
	const integration = created.integration;
	const integrationRid = integration.rid as string;
	const persisted = await kvGet<{ integrations: Record<string, { name: string; pipelineRid: string }> }>("hyperauto", "integrations");
	expect(persisted?.integrations[integrationRid]).toMatchObject({ name: "SAP Order to Cash", pipelineRid: integration.pipelineRid });
	expect(integrationRid).toStartWith("ri.hyperauto.main.integration.");
	expect(integration.pipelineRid).toStartWith("ri.eddie.main.pipeline.");
	expect(integration.ontology.objectTypes).toEqual(["KNA1", "VBAK"]);
	expect(integration.name).toBe("SAP Order to Cash");
	expect(created.integrationLogicVersionState.currentLogicVersion.version).toEqual({
		major: 1,
		minor: 0,
		patch: 0,
	});

	const loaded = await (
		await call("GET", `/integration/${integrationRid}`)
	).json();
	expect(loaded.integration.rid).toBe(integrationRid);
	expect(loaded.integration.configuration.v1.inputTables).toHaveLength(2);
	expect(
		loaded.integration.configuration.v1.configurationOptions.sourceConfiguration
			.type,
	).toBe("sap");

	const listed = await (
		await call("POST", "/integrations", { rids: [integrationRid] })
	).json();
	expect(listed.integrations).toEqual([loaded.integration]);

	const homeList = await call("POST", "/integrations");
	expect(homeList.status).toBe(200);
	expect((await homeList.json()).integrations).toContainEqual(loaded.integration);

	const state = await (
		await call("GET", `/integration/${integrationRid}/state`)
	).json();
	expect(state.stateType).toBe("STEADY");
	expect(state.state.type).toBe("live");

	const warnings = await (
		await call("GET", `/integration/${integrationRid}/warnings`)
	).json();
	expect(warnings.warnings).toEqual([]);

	const possible = await (
		await call("GET", `/integration/${integrationRid}/possible-inputs`)
	).json();
	expect(possible.possibleInputTables.length).toBeGreaterThanOrEqual(4);

	const suggested = await (
		await call("POST", "/integration/get-suggestion", {
			inputTables: ["KNA1"],
		})
	).json();
	expect(suggested.suggestedTables.map((t: { tableName: string }) => t.tableName)).toContain(
		"VBAK",
	);

	const explored = await (
		await call("POST", "/source/explore", {
			query: { type: "checkIfExists", checkIfExists: ["KNA1", "VBAK"] },
		})
	).json();
	expect(explored.tables.map((t: { name: string }) => t.name)).toEqual([
		"KNA1",
		"VBAK",
	]);

	const extractRid =
		loaded.integration.configuration.v1.inputTables[0].inputTable.extract.rid;
	const bulkExtracts = await (
		await callMagritte("POST", "/extract-store/extracts/bulk", [extractRid])
	).json();
	expect(bulkExtracts[extractRid].datasetId).toContain("-kna1-input");
	expect(bulkExtracts[extractRid].tableName).toBe("KNA1");

	const overviewData = await graphql(
		`query OverviewPageQuery($eddiePipelineRid: RID!, $outputFolderRid: RID!, $parentFolderRid: RID!) {
			eddiePipeline(rid: $eddiePipelineRid) {
				sandboxes {
					sandboxId
					backingBranchName
					latestVersion {
						snapshot {
							targets {
								target {
									... on EddiePipelineTarget_Dataset {
										dataset {
											rid
											_id
										}
									}
								}
							}
						}
						_id
					}
					_id
				}
				_id
			}
			outputFolderMetadata: resourceMetadata(rid: $outputFolderRid) { rid name }
			parentFolderMetadata: resourceMetadata(rid: $parentFolderRid) { rid name }
		}`,
		{
			eddiePipelineRid: integration.pipelineRid,
			outputFolderRid: integration.outputFolderRid,
			parentFolderRid: integration.parentFolderRid,
		},
	);
	const masterSandbox = overviewData.eddiePipeline.sandboxes.find(
		(s: { backingBranchName: string }) => s.backingBranchName === "master",
	);
	expect(masterSandbox).toBeDefined();
	expect(masterSandbox.latestVersion.snapshot.targets).toHaveLength(2);
	expect(
		masterSandbox.latestVersion.snapshot.targets[0].target.__typename,
	).toBe("EddiePipelineTarget_Dataset");
	expect(
		masterSandbox.latestVersion.snapshot.targets[0].target.dataset.rid,
	).toContain("-output");

	const objectTypeData = await graphql(
		`query ObjectTypeQuery($objectTypeId: String!) {
			objectTypeById(id: $objectTypeId) {
				rid
				id
				latest {
					status { __typename }
					properties { apiName _id }
					linksIncludingLinksToObjectTypesWithoutSearchableDatasources {
						linkType { linkType { rid _id } _id }
						_id
					}
					associatedActionTypes(pageSize: 50) {
						values { apiName _id }
					}
					displayName
					iconV2 { color locator }
					visibility
					_id
				}
				_id
			}
		}`,
		{ objectTypeId: "KNA1" },
	);
	expect(objectTypeData.objectTypeById.id).toBe("KNA1");
	expect(objectTypeData.objectTypeById.latest.properties).toHaveLength(3);
	expect(
		objectTypeData.objectTypeById.latest
			.linksIncludingLinksToObjectTypesWithoutSearchableDatasources,
	).toHaveLength(1);
	expect(
		objectTypeData.objectTypeById.latest.associatedActionTypes.values,
	).toEqual([]);

	const proposed = await (
		await call("POST", `/integration/${integrationRid}/proposal`, {
			type: "v1",
			v1: {
				...loaded.integration.configuration.v1,
				inputTables: [
					...loaded.integration.configuration.v1.inputTables,
					{
						included: true,
						inputTable: {
							type: "sourceInputTable",
							sourceInputTable: {
								tableName: "MARA",
								ingestionMethod: "SNAPSHOT",
							},
						},
					},
				],
			},
		})
	).json();
	expect(proposed.integration.proposal.configuration.id).toContain("proposal-");
	expect(proposed.integration.ontology.objectTypes).toContain("MARA");

	const proposalState = await (
		await call("GET", `/integration/${integrationRid}/state`)
	).json();
	expect(proposalState.state.type).toBe("proposalCreated");

	const clearedProposal = await (
		await call("DELETE", `/integration/${integrationRid}/proposal`)
	).json();
	expect(clearedProposal.integration.proposal).toBeNull();

	const deleted = await (
		await call("DELETE", `/integration/${integrationRid}`)
	).json();
	expect(deleted.deleted).toBe(true);

	const afterDelete = await (await call("POST", "/integrations")).json();
	expect(afterDelete.integrations.map((entry: { rid: string }) => entry.rid)).not.toContain(integrationRid);

	const missingRes = await call("GET", `/integration/${integrationRid}`);
	expect(missingRes.status).toBe(404);
});

test("ingests rows from a registered connection into input and output datasets", async () => {
	const dir = mkdtempSync(join(tmpdir(), "hyperauto-ingest-"));
	const path = join(dir, "erp.sqlite");
	const db = new Database(path);
	db.run("create table KNA1 (KUNNR text not null, NAME1 text, UMSATZ real)");
	db.run("insert into KNA1 values ('1', 'Acme', 10.5), ('2', 'Globex', null)");
	db.close();
	const sourceRid = "ri.magritte..source.hyperauto-erp-test";
	connections.push({ rid: sourceRid, name: "hyperauto erp test", type: "sqlite", config: { path }, secretRef: null });
	const created = await (
		await call("POST", "/integration", {
			name: "Live ERP",
			parentFolderRid: "ri.compass.main.folder.root",
			configuration: {
				type: "v1",
				v1: {
					sources: [
						{
							type: "SAP_ERP",
							locator: { type: "sapSourceLocator", sapSourceLocator: { sourceRid, context: { type: "direct", direct: {} } } },
						},
					],
					inputTables: [
						{ included: true, inputTable: { type: "sourceInputTable", sourceInputTable: { tableName: "KNA1", ingestionMethod: "SNAPSHOT" } } },
						{ included: true, inputTable: { type: "sourceInputTable", sourceInputTable: { tableName: "MISSING", ingestionMethod: "SNAPSHOT" } } },
					],
					configurationOptions: {},
				},
			},
		})
	).json();
	const rid = created.integration.rid as string;
	const status = await (await call("GET", `/integration/${rid}/ingest`)).json();
	const kna1 = status.ingest.find((item: { table: string }) => item.table === "KNA1");
	expect(kna1).toMatchObject({ status: "SUCCEEDED", source: "live", rows: 2 });
	const missing = status.ingest.find((item: { table: string }) => item.table === "MISSING");
	expect(missing.status).toBe("FAILED");
	expect(missing.error).toBeTruthy();

	const read = async (datasetRid: string) => (await execute(limit(scan(datasetRid), 100))).rows;
	expect(await read(kna1.inputRid)).toEqual([
		["1", "Acme", 10.5],
		["2", "Globex", null],
	]);
	expect(await read(kna1.outputRid)).toEqual(await read(kna1.inputRid));
	expect(schemaOf(kna1.outputRid, "master")?.fields.map((field) => field.name)).toEqual(["KUNNR", "NAME1", "UMSATZ"]);
	expect(objectTypeDefs.find((item) => item.id === "KNA1")?.properties.map((field) => field.name)).toEqual(["KUNNR", "NAME1", "UMSATZ"]);

	const more = new Database(path);
	more.run("insert into KNA1 values ('3', 'Initech', 7)");
	more.close();
	const rerun = await (await call("POST", `/integration/${rid}/ingest`, { tables: ["KNA1"] })).json();
	expect(rerun.ingest).toHaveLength(1);
	expect(rerun.ingest[0].rows).toBe(3);
	expect((await read(kna1.outputRid)).length).toBe(3);

	const build = await startRun(kna1.outputRid, "master");
	expect(build.status).toBe("SUCCEEDED");
	const after = await (await call("GET", `/integration/${rid}/ingest`)).json();
	expect(after.ingest.find((item: { table: string }) => item.table === "KNA1").lastRunAt).toBeTruthy();

	rmSync(dir, { recursive: true, force: true });
	connections.splice(connections.findIndex((item) => item.rid === sourceRid), 1);
});

test("an integration without a live connection ingests the bundled sample rows", async () => {
	const created = await (
		await call("POST", "/integration", { name: "Sample ERP", configuration: { type: "v1", v1: { inputTables: [{ included: true, inputTable: { type: "sourceInputTable", sourceInputTable: { tableName: "MARA" } } }] } } })
	).json();
	const status = await (await call("GET", `/integration/${created.integration.rid}/ingest`)).json();
	expect(status.ingest[0]).toMatchObject({ table: "MARA", source: "sample", status: "SUCCEEDED", rows: 2 });
});
