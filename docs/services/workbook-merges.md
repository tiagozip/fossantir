# workbook merges

`server/services/workbook-merges.ts` answers `MergeService` under `/vector/api/workbooks/{workbookRid}/merges`, the base the workbook client uses (`vectorApi`), and under the same path on `/ai-fde/api`, on top of the vector workbook store (`workbooks` and `saveWorkbook` exported from `server/services/vector.ts`).

- `POST /merges` takes `{sourceBranch, targetBranch?}` (target defaults to master) and stores `{mergeRid, workbookRid, sourceBranch, targetBranch, status, sourceVersion, targetVersion, resolutions}` in kv namespace `vector:merges`. the versions are sha256 fingerprints of both branches' nodes. answers `{merge}`.
- `GET /merges` reads persisted merges for the workbook and answers `{merges}`. Repeated `status` query parameters filter the result.
- `GET /merges/{mergeRid}` answers `{merge}`.
- `GET .../stale` is true when either branch's fingerprint no longer matches the stored one.
- `POST .../update` refreshes both fingerprints and answers `{merge}`.
- `POST .../resolveBoardMergeConflict` takes `{logicNodeId, takeFromSource}`, records the choice and answers `{updatedLogicNode}` with the chosen branch's node.
- `POST .../complete` copies source logic, display and data nodes into the target (nodes resolved to the target are skipped), optionally deletes the source branch (`shouldDeleteSourceBranch`), and marks the merge COMPLETED. a stale merge answers 409.
- `POST .../close` marks the merge CLOSED. closed or completed merges answer 409 on further writes.

every `POST` needs write access to the workbook.

shapes are inferred from the client calls, not captured.

# dataset metadata and telemetry reads

`server/services/foundry-metadata.ts` view metadata: `DELETE .../branches/{branchId}/view/version/{versionId}` removes only that stored version snapshot. `server/lib/telemetry-metrics.ts` accepts search filter names given as `{name: "x"}` objects as well as plain strings, which the v2 session search client sends. tests: `merge-service.test.ts`, `metadata-operations.test.ts`, `foundry-metadata-view.test.ts`, `metrics-data-query.test.ts`, `metrics-metadata-query.test.ts`.
