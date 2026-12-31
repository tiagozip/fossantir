# contour-backend-multiplexer

## Deployed apps

The deployed apps portion of contour-backend-multiplexer is backed by `server/services/deployed-apps.ts`.

### Runtime model

`POST /contour-backend-multiplexer/api/deployed-apps/{rid}/start` runs compute module containers without a host container runtime.

Instead it uses an in-process pod supervisor (`server/lib/compute-module-pods.ts`) that launches docker-archive images under a sandbox (`server/lib/container-runtime.ts`). The sandbox uses bubblewrap and cgroup v2 to provide basic isolation, resource limits, and log capture.

Images are resolved from the artifacts service using `layout=docker`, by reading the uploaded docker archive bytes (`server/services/artifacts.ts`).

### Diagnostics

`GET /contour-backend-multiplexer/api/deployed-apps/{rid}/{branch}/{moduleId}/diagnostics` is populated from the in-memory pod supervisor:

- replicas are derived from the running pods
- containerStatuses report image pull failures (`ErrImagePull`) and running/terminated states
- logs are sourced from the sandbox stdout/stderr capture
- metrics are sampled in-process and written into the foundry telemetry service under the synthetic owning rid `${appRid}:container`

The GraphQL gateway resolves `branch.module(moduleId)` by calling into deployed-apps and exposes `moduleDiagnosticInfo` off the same pod state.
