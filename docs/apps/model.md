# model

`/workspace/model/info/{model}` renders. the model app's shell chunks were never captured, so it used to crash with `Minified React error #306` after six 404s. they are now rebuilt from other apps' bundles (see `docs/guides/shell-chunks.md`):

- 96855, 57735, 54748, 53707, 92582, 62288, 36171 and 88525 come from `scripts/shell-chunks/build-chunks.cjs model` and live in `patches/model/`.
- 39788 holds `ResourceTitleContainer` (module 497901). it is hand written in `patches/model-resource-title.js`, like the other `*-resource-title.js` patches.

`server/services/graphql-gateway.ts` serves the model asset queries for `ri.models.main.model.demo` and any model that a Model Studio run trained into. what each tab needed:

- every tab gates on `globalPermissions.canViewModelApp`, which is now `true`. without it the page shows "Missing permissions".
- overview sends `ModelVersionQuery`. the gateway used to answer it from a hand written short query that left out `SourceModelVersion`, so the client crashed reading `catalogDatasetInputs`. the variant now holds the full bundle query with all its fragments.
- overview also sends `GetArtifactImages` for the model rid. it was missing from the persisted queries, and `artifactsRepository` for a `ri.models.` rid now answers an empty `packagesByName` list.
- `GET /models/api/model/{model}/versions/{version}/containerConfig` answers 204, which the client reads as "no container config".
- details reads `resourceMetadata.project.granularUsage`, which is now an empty list, so it shows "No usage in time range".
- experiments reads `modelExperiments`, `modelExperiment`, `searchModelExperiments`, `POST /models/api/experiments/series/read/v2` and `POST /models/api/experiments/artifacts/table/read`. see `docs/services/models-experiments.md`.

a 2026-11-26 headless chromium check on port 6305 opened the overview, live deployment, experiments, evaluation and details tabs with no failed requests and no page errors. with two Model Studio runs trained into the demo model, the experiments tab listed both runs and drew a metrics chart per series.

the client shows its own "Invalid URL" state without a model rid, so the server redirects bare `/workspace/model` to the seeded demo model.
`har/explore/` is also absent from this checkout and `/srv/fossantir/har`, but that is no longer a blocker for the current route: the seeded demo model payload in `graphql-gateway.ts` and its API test are enough to satisfy the bundle's recovered contract for `ri.models.main.model.demo`. Any future work beyond the seeded demo model still needs new tenant captures or additional bundle-derived shapes.

## Trained versions

The model page's branch version list now comes from Model Studio. `modelBranch` in `server/services/graphql-gateway.ts` lists every version in `trainedVersions` (`server/services/models.ts`) for the model rid, newest first, and only falls back to the synthetic version "1" when the model has no trained versions, which keeps the seeded demo model working. `Model.version(versionRid)` fills `version`, `created.time` and `versionNotes` from the trained version, and `ModelVersion.experiment` resolves through `experimentNode`, the same resolver the Model Studio runs page uses, so the sidebar shows the training run's experiment instead of "No experiment". `server/services/models.test.ts` ("training run reads the dataset...") trains two versions and proves both are listed and that version 1 carries its experiment rid.
The model app's router needs a model rid in the path and has no landing view, so the server redirects bare `/workspace/model` (including its query string) to the seeded demo model at `/workspace/model/info/ri.models.main.model.demo`. That route renders the full model asset view: the resource header, the Overview, Live deployment, Experiments, Evaluation and Details tabs, the branch selector, and the About and Schedule sections. A fresh-database sweep of the bare route follows the redirect and renders that real seeded model with 0 chunk 404s, 0 console errors and no `[stub]` calls.

## Missing chunks

The model app requested six chunks that are not in the corpus. Five belong to the workspace chrome, and `scripts/shell-chunks/build-chunks.cjs model` rebuilds them from donor bundles (see [shell-chunks.md](../guides/shell-chunks.md)):

| chunk | contents |
| --- | --- |
| 96855 | `NotificationListener` (entry 107045) |
| 92582 | walkthrough entry (entry 19) |
| 53707 | entry 922598 |
| 54748 | entry 981744 |
| 57735 | `FavoriteSections` (entry 292249) |

The builder also writes 36171, 62288 and 88525. The route never requests them, so they are deleted and left out of `server/lib/shell-chunks.ts`.

The sixth chunk, 39788, holds `ResourceTitleContainer` (module 497901), which the resource header lazy-loads. `patches/model-resource-title.js` registers that module against `foundryModelAppJsonpFunction`, built from the bundled React. It renames through `POST /compass/api/resources/{rid}/name`, the same way the machinery title does.

## Handlers

- `server/services/graphql-gateway.ts` serves the model asset view queries (`ModelBranchSelectionData`, `ModelAssetViewAppQuery`, `ModelAssetBranchSelectDeploymentStatus`, `ModelAssetDeploymentStatusQuery`, `ResourceHeaderQuery`). The model, branch and version resolvers now read `server/services/models-registry.ts`'s Postgres-backed map: model names/descriptions, branch names, version IDs and notes come from writes. Nonexistent models, branches and versions return null instead of a fabricated demo. The demo model is seeded on first start; the seeded resource gives its title and path.
- `ModelVersionQuery` now uses the bundle's full text, including the `SourceModelVersion` fragment. The Details tab maps `modelLineage.catalogDatasetInputs` and `modelVersionInputs`, and the old short query left both undefined.
- `globalPermissions.canViewModelApp` is true. When it was missing, the Overview showed "Missing permissions".
- `GetArtifactImages` resolves `artifactsRepository(repositoryRid: <model rid>)` to a local repository. `packagesByName(layout)` lists that repository's packages from `server/services/artifacts.ts`. The demo model has no docker images, so the list is empty.
- `server/services/models-registry.ts` seeds the demo model with version `1`. `GET /models/api/model/{rid}/versions/{version}/containerConfig` returns the stored configuration, or a 22-byte empty zip for any existing version without one. The client treats that exact value as "no container config"; nonexistent versions still return 404.

Tests: `server/test/model-asset-gateway.test.ts` and `server/test/models-registry.test.ts`.

## Fresh database recheck

On 2026-11-28, a fresh Postgres database rendered bare `/workspace/model` through its redirect to `/workspace/model/info/ri.models.main.model.demo`, with the model header, overview and tabs and no errors, failed requests, chunk 404s or stubs. A second model, `Regional demand sweep`, was created through `POST /models/api/model/v2` and given a `master` version through `POST /models/api/model/{rid}/versions`. After restarting the server, its own RID route rendered the persisted name and tabs with the same clean sweep. Before the container-config fix, this version produced a 404 because it had no stored configuration. `server/test/models-registry.test.ts` verifies both the empty zip and stored configuration, and the operation tracer records a registry memory read for each.

## Still open

Models created through `POST /models/api/model` with versions posted to `/models/api/model/{rid}/versions` also render at `/workspace/model/info/{rid}`. A created Regional forecast model still rendered its own name after restarting the server (0 chunk 404s, console errors, failed requests or stubs). The bare route redirects to the seeded demo because the client router requires an ID. The replacement resource-title chunk renders the resource name and calls the Compass rename route, but registry-only models have no Compass resource yet, so rename and Compass tree discovery of registry-created models need integration. Notifications opens, but clicking AIP Assist still requests three missing shared shell chunks; that interaction is outside the clean overview sweep.
