# MakeService2

Monocle's build panel creates `MakeService2` with `fetchClient(..., "monocleApi")`, so operations live at `/monocle/api/make2`. The client sends `{type, selectedDatasets, branch, fallbackBranches}` to `makePreview`, and reads `staleJobSpecs`, `nonStaleJobSpecs` and `makePreviewJobSpecs`. Job specs carry `rid`, `branch`, `isStale` and `outputDatasets[{rid, buildPermission}]`, which match the panel's rendering code.

- `POST /make2/preview`: resolves the build2 dependency graph from `SELECTED`, `UPSTREAM` or `INBETWEEN`. A job is stale when it has never succeeded on the branch or when its output or any input committed after the latest successful build.
- `POST /make2/preview-schedule2`: same preview, taking a `scheduleRid` and resolving selected datasets from that schedule's persisted run-build selections.
- `POST /make2/schedule-hierarchy`: preview plus topological `order` and direct `dependencies`.
- `POST /make2`: checks write access, runs the same graph through build2's real build executor, records the runs and returns `buildRid` (the graph RID), `builds` and the preview.

`server/test/make2.test.ts` contrasts a selected-only plan with an upstream plan for the same dataset and verifies the executed graph matches the upstream preview.

Unknown datasets return 404. Cycles return invalid argument. Fallback branches are accepted but resolved as build2 does. Remote job variants and unreadable inputs are not modelled, so `buildPermission` is empty.
