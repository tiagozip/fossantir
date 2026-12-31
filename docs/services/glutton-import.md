# Glutton imports

Eight GluttonImportService operations are implemented under `/ai-fde/api/glutton-import` and covered by `server/test/glutton-import.test.ts`.

`enable` accepts `foundryNamespaceRid`, `gothamNamespaceRid`, optional `mpxSystemId` and `classificationMarkings`, creates two catalog datasets using the existing resource/branch store, and persists an import in PostgreSQL KV. Reads return the import; namespace listing returns `{gluttonImports}` scoped to either namespace. `update-config` merges `{importRid, config}` and updates classification markings. `pause` prevents new builds. `build` persists an idempotent queued job with a configuration snapshot; cancellation marks that job canceled and clears its running-job pointer. Delete removes the import without deleting its datasets or job history.

The client bundle explicitly reads `importRid`, `gothamNamespaceRid`, `gothamToGluttonDatasetRid`, `gluttonContextDatasetRid`, `state`, `config`, `mpxSystemId` and `classificationMarkings`. No captured responses exist. Mutations return the resulting record as a useful local extension. Queuing is real; processing a remote Gotham namespace requires a source connector and is not claimed to run locally.
