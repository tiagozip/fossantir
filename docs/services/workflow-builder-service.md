# WorkflowBuilderService

`server/services/workflow-builder.ts` uses the existing `workflow-builder/state` PostgreSQL kv row and Compass resources. Legacy `/work-builder` operations are exposed under `/flow/api`, the client key used by the lineage bundles, and `/workflow-builder/api`.

Create accepts `{name, parentFolder, ontologyRid}` and returns `{workflowDetails, initialSandbox}`. Get returns workflow metadata and sandbox ids; sandbox get returns `{workflowDetails, sandboxDetails, versionDetails}`. Save accepts `{currentVersionId, workflow}` and rejects stale versions. Check validates node ids, including duplicates, either from the supplied graph or from a saved sandbox. Publish validates and copies a sandbox version into the published state. Migration preserves legacy nodes as the current snapshot's display nodes; conversion of legacy entities into executable trigger definitions is not attempted.

Branch create, rebase and merge use the existing commit graph. Create now rejects duplicates and missing source branches; merge/rebase reject nonexistent target commits. Commit and metadata reads return the persisted snapshot and attribution.

`server/test/workflow-builder-operations.test.ts` verifies legacy sandbox, migration and branch queries (`branches`, `branchMetadata`, `merge-base`, commit `history`), and `server/test/workflow-runtime-operations.test.ts` verifies `WorkflowChecksService` (`check`, `check-releasable`), `WorkflowOperatorService` (`pause-trigger`), `WorkflowExecutionHistoryService` (`execution-details`, `latest-object-runs`) and `WorkflowReleaseService` (`async`, `latestVersion`, version reads). Traces record PostgreSQL writes, shared workflow memory reads and input-dependent validation.
Worktree autosaves are branch-scoped. `POST /workflow/worktree/{workflowRid}` reads the snapshot or null; `/set` returns its version, and `/clear` removes it. `server/test/workflow-builder.test.ts` exercises these paths and the stale-version conflict.

The legacy builder tests dispatch through the router at both API bases. They verify independent workflow identities, sandbox version conflicts, and independent published versions. Traces record PostgreSQL writes, shared workflow memory reads and input-dependent legacy validation.
