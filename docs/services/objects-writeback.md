# objects-writeback / actions

`server/services/objects-writeback.ts` serves `ActionsService` under `/actions/api` (the paths in the bundles are `/actions/...`, so the full path is `/actions/api/actions/...`) and `WritebackService` under `/objects-writeback/api/writeback/...`. `server/services/phonograph2.ts` also delegates `/phonograph2/api/writeback/...` to `WritebackService`.

## action types

There is no stored ontology, so action types are derived from the dataset-backed object types in `object-set-service`. Each object type `T` gets three action types:

- `ri.actions.main.action-type.create-T`
- `ri.actions.main.action-type.modify-T`
- `ri.actions.main.action-type.delete-T`

Parameters are keyed by `ri.actions.main.parameter.<kind>-T.<name>` or by the bare name. `<name>` is a column name, or `objectRid` for modify and delete (an object rid in the `ri.phonograph2-objects.main.object.T.<pk>` form, or a primary key value). Values may be plain or Conjure unions (`{type: "string", string: "x"}`).

## endpoints

- `POST /actionsV2` returns `{outcome: {type: "success", success: {actionRid, synchronouslyPropagated}}}`, the shape `isApplyActionResponseV2` checks in the client.
- `POST /actions` returns `{actionRid, synchronouslyPropagated}`. `POST /actions/async` returns `{actionRid}`.
- `POST /actions/apply/table-edit` and `table-edit-v2` return `{type: "responses", responses: {<rowId>: {type: "success", success: {actionRid}}}}`.
- `POST /actions/validate` and `validatePreview` return a tagged validation response. `bulk-validate` wraps validation responses by request key.
- `GET /actions/getApplyStatus/{rid}` returns `{status: {type: "actionSubmitted", actionSubmitted: {stages: {}}}}`, or `actionNotFound`.
- `GET /actions/edits/{rid}`, `POST /actions/edits-v2` and `edits-v3` return the recorded edits.
- `POST /actions/revert/validate` returns `{type: "valid"}` or `{type: "invalid", invalid: {type: "laterEdits" | "alreadyReverted" | "notFound"}}`. `POST /actions/revert` returns `{type: "success"}` or `{type: "failure", failure: {type: "invalid", ...}}`. A revert is refused when the row differs from what the action wrote.
- `POST /actions/types/load`, `load/all`, `load/versioned`, `loadFromOntology`, and `PUT /actions/types/load/enriched/metadata` return the generated action types keyed by rid. `POST /actions/types/modify` is a no-op. These response shapes are guesses, since no captured body exists.
- `POST /actions/features` and `validate-actions-user-criteria-for-user` return permissive stubs.

## state

An applied action rewrites the first or matching `.csv` file of the object type's dataset in `store.files`, so `object-set-service` and `phonograph2-objects` see the change immediately. Each edit is also pushed to `editLog` from `edits.ts`, so edit history for the object shows it. Action records live in memory and reset with the server.

Rows are parsed and written with the quoted csv helpers in `server/lib/csv.ts`, so values can hold commas, quotes and line breaks. A modify action may change the primary key: the row keeps its position, the edit records the new key, and the action is refused with "already exists" when another row has it (or "is required" when it is empty). Reverting such an edit puts the old key back. Datasets backed by a connection (virtual datasets) are readable but every write to them is refused with "the backing dataset is virtual and read-only". Validation errors return HTTP 400 with `Default:InvalidArgument`. `server/test/dataset-records.test.ts` covers these cases.

## validation contract regression

`fdad6ed22f9421020af06aab66084cb4d0a810870223dad3a39fd875216977d5.js` reads the `invalidResponse` union member and its `parameterResults`, `sectionResults`, `securityRequirementsResults`, `results` and `invalidDependencies`. the unknown-action handler now supplies both missing maps. the smoke test checks this union instead of the obsolete flat parameter array.

## writeback datasets

The exported `writebackDatasets` service in `server/services/objects-writeback.ts` implements `WritebackService` under `/objects-writeback/api/writeback` and persists state via `kvGet`/`kvWriter` under `("objects-writeback", "writeback")`. Every seeded dataset-backed object type starts with a registered `WritebackDataset` record for its backing dataset RID (`outputMode: "DATASET"`, status `upToDate`).

- `POST /writeback/batchGet` accepts `{ writebackDatasetRids: string[] }` and returns `{ writebackDatasets: Record<string, WritebackDataset> }` containing known writeback datasets and omitting unknown RIDs. Malformed `writebackDatasetRids` values return HTTP 400 with `{ errorCode: "INVALID_ARGUMENT" }`.
- `POST /writeback/datasets` creates a `WritebackDataset`, materializes its Compass resource, branch, schema, transaction, and CSV snapshot when backed by a new dataset, and returns the created record.
- `GET /writeback/datasets/{writebackDatasetRid}`, `PUT /writeback/datasets/{writebackDatasetRid}`, and `DELETE /writeback/datasets/{writebackDatasetRid}` read, update, and remove writeback dataset specs.
- `DELETE /writeback/datasets/{writebackDatasetRid}/branch/{ontologyBranchRid}` clears the selected branch's writeback status. For generated outputs it also removes that branch's materialization (schema, transactions and files), leaving the default and sibling branches intact. `DELETE /writeback/resources/{writebackDatasetRid}` unregisters the writeback and removes generated output from the catalog without deleting an existing dataset registered as an export target. Both operations return 204 and are idempotent. The bundle confirms the methods and argument order; no captured response exists.
- `POST /writeback/datasets/{writebackDatasetRid}/build` writes a fresh `SNAPSHOT` transaction with mapped CSV columns for the target object type and returns `{ writebackDatasetRid, transactionRid, status }`.
- `POST /writeback/status` returns `{ statuses: Record<string, WritebackDatasetStatus> }` (`upToDate` for registered datasets, `notIndexed` for unknown RIDs).
- `POST /writeback/getExportPermissionsForObjectType/{objectTypeRid}` returns `{ permittedOutputModes }` granting `["DATASET", "RESTRICTED_VIEW", "STREAM"]` on the object type's datasources.
- `POST /writeback/getDatasetsForObjectType/{objectTypeRid}` and `POST /writeback/batchGetDatasetsForObjectTypes` return `{ writebackDatasets, nextPageToken }`.
- `GET /writeback/datasets/{writebackDatasetRid}/transaction/{transactionRid}/columnNames` and `.../info` return the property-to-column mapping and transaction metadata.

`server/test/writeback-datasets.test.ts` covers `batchGet` returning the seeded writeback dataset for a dataset-backed object type, omitting unknown rids while keeping a nonempty map, rejecting malformed rids with 400, and `getDatasetsForObjectType`/`status` reporting the seeded record as `upToDate`. The deletion tests check branch isolation, registration removal, and the resulting PostgreSQL catalog state.
