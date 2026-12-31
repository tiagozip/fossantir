# taurus

`/taurus/api` is Foundry's workflow service (logic and rule definitions used by monitoring and rule editors), not the Map app. The client calls `WorkflowService` with five methods, all covered in `server/services/taurus.ts`. State is in PostgreSQL.

| method | path                                                        | notes                                                                     |
| ------ | ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| POST   | `/workflow`                                                 | mints `ri.taurus.main.workflow.<uuid>`, returns `{workflowRid, workflow}` |
| GET    | `/workflow/{workflowRid}`                                   | returns `{workflow}`                                                      |
| PUT    | `/workflow/{workflowRid}`                                   | replaces the workflow, bumps `version`, returns `{workflow}`              |
| DELETE | `/workflow/{workflowRid}`                                   | returns `{}`                                                              |
| GET    | `/workflow/{workflowRid}/output/{outputId}/{outputVersion}` | returns `{output}` from `workflow.outputs` matched on `outputId` or `id`  |

Shapes read by the client: `workflow.inputs` (items of type `dataset`, `objectType` or `linkType`), `workflow.outputs`, `workflow.transformV2` (optional `streaming`), and `output.definition.definition` with `type: "dataset"` and `dataset.schema.fields`. A workflow with empty `inputs` and `outputs` opens in the client.

Unknown rids return 404 with `Taurus:WorkflowNotFound`, unknown outputs `Default:NotFound`, in the usual conjure error body. Request body shapes for create and modify are not in the client bundles, so the handler accepts either `{workflow: {...}}` or the bare workflow. The error names and the create response keys are inferred, not captured.
Unknown rids return 404 with `Taurus:WorkflowNotFound`, unknown outputs `Taurus:OutputNotFound`, in the usual conjure error body. Request body shapes for create and modify are not in the client bundles, so the handler accepts either `{workflow: {...}}` or the bare workflow. The error names and the create response keys are inferred, not captured.

## Rule execution

The client bundles carry no execution endpoint for Foundry Rules, so fossantir adds its own rule model and two endpoints on the same service. A workflow may carry a `rules` array. Each rule has `id`, `name`, an optional `input` dataset rid (the first dataset in `inputs` otherwise), `enabled` (default true), `logic` (`and` by default, or `or`) and `conditions`, each `{column, operator, value}` with operator `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `contains`, `in`, `isNull` or `notNull`.

| method | path                                  | notes                                                                                   |
| ------ | ------------------------------------- | --------------------------------------------------------------------------------------- |
| POST   | `/workflow/{workflowRid}/execute`     | body `{branch?}`, runs every enabled rule and returns the run record, 400 when it fails |
| GET    | `/workflow/{workflowRid}/runs`        | returns `{runs}`, newest first, capped at 50                                            |

A run filters each rule's input dataset through the query engine and writes one SNAPSHOT transaction to every dataset output (`datasetRid`, `dataset.rid` or `definition.dataset.rid` on the output). The output file `rule-matches.csv` holds the matching input rows plus `rule_id` and `rule_name` columns. The run record has `status`, `branch`, `workflowVersion`, timestamps, `matchesByRule`, and per output `transactionRid` and `rowCount`, or `error` on failure. Runs are stored on the workflow and survive a PUT.

Building a workflow output dataset through build2 also runs the workflow: `runPipelineBuild` in `server/services/pipeline-executor.ts` falls back to `buildFallbacks` when no pipeline targets the dataset, and taurus registers one there. Schedules on the output dataset therefore execute rules as well.

## job specifications

`POST /{workflowRid}/jobSpec` stores batch and streaming specifications independently on the existing workflow row. The status calls return the creation workflow version in the client’s tagged `spark` or `streaming` context, so an edited workflow can detect an older specification. The unqualified status prefers batch and falls back to streaming. Upsert registers a specification; it does not start a run. `server/test/taurus-job.test.ts` checks that replacing a batch spec updates its creation version without changing the streaming spec. Traced calls for all three operations reach PostgreSQL.

The job specification test calls these operations through router dispatch, checks workflow isolation and streaming fallback, and checks that deleting a workflow makes both status routes return `Taurus:WorkflowNotFound`. The bundle binds `TaurusJobService` to `taurusApi`; the operation extractor pins this binding to prevent a different candidate endpoint from hiding the handlers.
