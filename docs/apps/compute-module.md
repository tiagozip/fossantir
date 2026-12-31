# compute-module

shell `server/shells/compute-module.html`, route `/workspace/compute-module`. backend: `server/services/deployed-apps.ts`, documented in `docs/services/deployed-apps.md`.

## routes

- `/workspace/compute-module` is the landing page. recent modules list from `recents`, and Create opens the setup wizard.
- `/workspace/compute-module/create` is the wizard. a created module continues at `create?resourceRid=<rid>`.
- `/workspace/compute-module/<rid>/overview`, `functions`, `configure`, `logs`, `metrics`, `history`, `run/<runRid>/...` and `docs` are the module tabs.

## what works

checked with headless Playwright against a local server with the remote chunk fetch off.

- the landing page renders: sidebar favorites load, the recent-modules list shows created modules, and Create opens the setup wizard. the Marketplace examples card loads from stand-ins in `patches/compute-module/` for the absent chunks 48714, 43554 and 45360. 48714 defines module 421632 with a `MarketplaceExamplesCard` that shows an empty "No examples installed" state, and the other two are empty chunks. there is no Marketplace example catalog behind it yet.
- the wizard works end to end: name, `Select location` (opens the Save dialog, Browse lists projects, Save sets the location), Create compute module (`POST /contour-backend-multiplexer/api/deployed-apps`), then execution mode. Save sends `UpdateExecutionModeMutation` and the choice survives a server restart and a reload.
- the module detail page mounts. overview, functions, configure, metrics and history render with the header (name, Start, Share, tab bar).
- configure shows execution mode, permissions, containers, sources, volumes, scaling, scheduled overrides, concurrency, replica termination thresholds and module persistence, and the forwarder resource and time-based replica override sections open. the containers table resolves the stored `artifactsRepoRid` to the repository name and its Compass path, and the volumes table lists the saved volumes with their type.
- a configuration saved over `PUT /deployed-apps/<rid>` round-trips: the configure tab reloads the containers, their repository, image, tag, environment variables, resources, volume mounts, commands, arguments, probes and telemetry spec, plus the volumes, the full scaling config and the replica termination thresholds. overview's specification graph shows the same containers with their CPU and memory requests and limits.
- Start is disabled with a tooltip until a container is set (the client's own rule: no `jobSpec`). after `PUT /deployed-apps/<rid>` with a container, Start moves the module to Running, the header shows Stop, and overview mounts the specification graph (replicas, containers, repository, image, tag).
- the module appears in its project in Compass and in recents. the file list labels it "Compute module": the client builds a resource type from the rid, and only `ri.foundry.main.deployed-app.<uuid>` parses as the foundry deployed-app type, so modules use that rid shape. a container's `artifactsRepositoryRid` must be a real `ri.artifacts.main.repository.<uuid>` (create one with `PUT /artifacts/api/repositories`) or the client throws "Illegal resource identifier format".

## stand-in chunks

the tenant returns 503 for nine chunks the module needs, so the real files cannot be fetched. `patches/compute-module/` holds stand-ins, served under the real hashes by `server/lib/compute-module-chunks.ts` (`computeModuleBundleAliases`, spread into `bundleAliases` in `server/index.ts`).

| chunk | hash | stand-in |
| --- | --- | --- |
| 96855 | `00ec41a6` | donor chunk `d32946e3` with its transitive modules |
| 91423 | `be1255ea` | donor chunk `8c81d6dd` with its transitive modules |
| 92582 | `bd7b96e4` | donor chunk `1617992e` with its transitive modules |
| 38008 | `73986332` | hand-written `ForwarderResourceConstraints` and `TimeBasedReplicaOverrideConfiguration` (plain inputs, 4 and 4 fields) |
| 39788 | `440fc462` | hand-written `ResourceTitleContainer` (icon and name only) |
| 95047 | `a94c8f09` | `SaveResourceDialogContent` from the carbon chunk `6babd292`, plus the modules the configure chunk `65701ece` needs |
| 3900, 94010, 9662 | `6916a1f6`, `f8f26ecd`, `75bcc08b` | empty chunks, so their `Promise.all` resolves |

`node --max-old-space-size=6000 scripts/compute-module/build-chunks.cjs` regenerates the donor-built files from `bundles/frontend/`. it rewrites the jsonp global to `foundryComputeModuleAppJsonpFunction` and copies every module the donor needs that the compute module bundle does not already define. the donor modules come from other apps' builds of the same webpack modules, so they are the same code, but the stand-ins are not the original chunks: any export the real chunk had beyond what the screens call is missing.

## client blockers

- the logs tab ("An error occurred while loading logs panel") and the replica logs panel still need lazy chunk 84690 (`f2ded4e3`, absent, 503). a 2026-11-23 Playwright recheck against `http://127.0.0.1:6290/workspace/compute-module` still fails on that chunk before any logs API call can run.

## tests

- `server/test/compute-module-chunks.test.ts` asserts that every compute-module stand-in alias points at a real patch file, that each patch pushes the expected chunk id into the compute-module jsonp global, and that the hand-written/donor-backed stand-ins still export the modules the compute-module screens bind (`ForwarderResourceConstraints`, `TimeBasedReplicaOverrideConfiguration`, `ResourceTitleContainer`, `SaveResourceDialogContent`).

## limits

no container runtime exists, so Running is a recorded state. see `docs/services/deployed-apps.md`.
