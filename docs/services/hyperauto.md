# hyperauto

`POST /hyperauto/api/integration` is verified by `server/test/hyperauto.test.ts`: the requested name and generated pipeline RID are checked directly in the persisted Postgres KV, the input tables, generated pipeline and ontology types are read back after creation, and registered SQLite connection data is ingested into the input and output datasets. Operation traces record Postgres persistence and SQLite execution.

`server/services/hyperauto.ts` implements `IntegrationService` (`hyperautoApi`) at `/hyperauto/api` for `@foundry/hyperauto-app` (`bundles/frontend/ad7244e4463ca06124104b7bc84115906c0e607675497ecad41be693f3efa6ce.js`).

## endpoints

- `POST /integration` (`createIntegration`) creates an integration (`ri.hyperauto.main.integration.<uuid>`), materializes its input/output datasets (`ri.foundry-catalog.main.dataset.*`), Magritte extracts (`ri.magritte.main.extract.*`), Eddie pipeline (`ri.eddie.main.pipeline.*`), and optional Ontology object types and link types, persists the record to PostgreSQL via `kvWriter("hyperauto", "integrations", ...)`, and returns `{ integration, integrationLogicVersionState }`. The seeded SAP ERP Source (`ri.magritte.main.source.sap-erp`) is exposed as a `files` row in `connections` so `datasetSources` correctly links pipeline outputs to the source.
- `GET /integration/{integrationRid}` (`getIntegration`) returns `{ integration, integrationLogicVersionState }` or HTTP 404 `Hyperauto:IntegrationNotFound`.
- `DELETE /integration/{integrationRid}` (`deleteIntegration`) removes the integration and persists the change.
- `GET /integration/{integrationRid}/state` (`getIntegrationState`) returns `{ stateType: "STEADY", state: { type: "live", live: {} } }` when no proposal is active, or `{ stateType: "STEADY", state: { type: "proposalCreated", proposalCreated: { pipelineRid, proposalId } } }` when a proposal exists.
- `POST /integration/{integrationRid}/proposal` (`createIntegrationProposal`) applies the updated `Configuration` (`v1`), creates a `proposal` with `{ rid, configuration: { id, configuration }, createdBy, createdAt, updatedAt, state: "APPLIED" }`, re-materializes datasets/extracts/pipeline/ontology, and returns `{ proposal, integration, integrationLogicVersionState }`.
- `DELETE /integration/{integrationRid}/proposal` (`deleteIntegrationProposal`) clears the active proposal and returns `{ integration, integrationLogicVersionState }`.
- `POST /integration/possible-inputs` (`getPossibleInputTablesForSources`) resolves `sources` through the existing connections and dataset folders and returns `{ inputTables, possibleInputTables }`. `GET /integration/{integrationRid}/possible-inputs` (`getPossibleInputTables`) does the same for the sources saved on the integration, and lists the bundled SAP catalog only when that source is the seeded sample.
- `GET /integration/{integrationRid}/warnings` (`getIntegrationWarnings`) returns `{ warnings, integrationWarnings: { warnings } }`. `inputMissingSchema` lists included tables that the live source does not have or whose input dataset has no schema. `linkKeyReferencesColumnsNotInSchema` lists tables that lack the key column of a generated link, and only appears while `generateForeignKeys` is on. The client also knows `linkKeysInvalid`, `primaryKeyContainsZeroColumns` and `deduplicationSkippedForStreamingIngestion`, which are not reported because introspection does not return primary keys and extracts always run as snapshots.
- `POST /integration/get-suggestion` (`getSuggestedTables`) matches `useCaseText` against the supplied source, respects `tableSpace` and omits existing `inputTables`. `/source/explore` also uses the supplied source locator. Legacy calls without a source retain the SAP demo catalog. `server/test/integration-operations.test.ts` verifies live discovery against a small SQLite source.
- `POST /source/explore` (`exploreSource`) supports both `query.type === "checkIfExists"` (filtering by `checkIfExists` table names) and `query.search` substring matching, returning `{ tables: [{ name, description }] }`.
- `POST /integrations` (`getIntegrations`) and `GET /integrations` return `{ integrations, values, nextPageToken: null }` for the HyperAuto pipelines list view and smoke tests.

## companion endpoints and patches

- `server/services/magritte-coordinator.ts` persists and serves extracts (`POST /extract-store/extracts/bulk`, `GET|POST /extract-store/extracts/source`, `POST /extract-store/extracts/metadata`, `POST /streaming/extracts/get-bulk`), source configuration (`GET /source-store/source/{sourceId}/config`), and SAP custom exploration (`POST /explore/custom/{sourceRid}/custom-request` for `validateSapObjects`, `getSapObjects`, `getAboutText`, `getContexts`, and `getFeatureList`).
- `server/services/eddie.ts` enriches `snapshot.targets` with `EddiePipelineTarget_Dataset` and nested `target.dataset` fields so `OverviewPageQuery` and `runPipelineBuild` both resolve output datasets.
- `server/services/job-tracker.ts` supports `outputDatasetRids` in `POST /job-tracker/api/jobs/mostRecentJobsForDatasetsV2` and `filter.jobOutputRids` in GraphQL `jobs`.
- `server/services/graphql-gateway.ts` resolves root `eddiePipeline`, `source` (`MagritteSource`), `objectTypeById` (`associatedActionTypes`), and `canCreateHyperAutoIntegration` on `ResourceMetadataPermissions`.
- `patches/hyperauto-resource-title.js` provides chunk `39788` (`ResourceTitleContainer`, aliased in `server/index.ts`) for `/workspace/hyperauto/pipeline/:integrationRid`.

## verification

Verified with `bun test server/test/hyperauto.test.ts` and headless Playwright against `/workspace/hyperauto/pipeline`, `/workspace/hyperauto/pipeline/:integrationRid` (Overview, Inputs, Output Datasets, Configuration, Edit Mode, and Create Proposal), `/workspace/hyperauto/create/ri.magritte.main.source.sap-erp`, `/workspace/hyperauto/create/sap-v2/ri.magritte.main.source.sap-erp`, and `/workspace/hyperauto/create/sap-folder/ri.compass.main.folder.sap-erp-tables` with zero page errors and zero `[stub]` hits.

## Connection access

A live pull only happens when the caller may use the referenced Magritte source: an admin, or the user who created that connection. Everyone else gets the bundled sample rows and an empty table listing instead of another tenant's data, so `/integration`, `/integration/possible-inputs`, `/integration/{rid}/ingest` and `/source/explore` never read a connection on an unauthorized caller's behalf.
