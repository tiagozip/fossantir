# app shells

`server/shells/<app>.html` is the server-rendered page for `/workspace/<app>`. an app without a file gets the compass shell, which shows "Page not found" for unknown routes.

## adding one

capture the page from an account that can open the app, put it in `har/shells-new/` (gitignored), then run

```
SHELLS_SOURCE=har/shells-new bun scripts/shells/build-shell.ts <name>...
```

`scripts/shells/build-shell.ts` takes the app's `x-workspace-application-entry-manifests` and icon from the capture and puts them on top of the templates shell chrome: `<base>`, deferred script tags for the unlocalized scripts, stylesheet links, preload links and the `x-workspace-entry-manifests` meta. the page environment data is the fossantir one, not the captured one. then add the app name to `server/test/app-shells.test.ts`, which checks the manifest, the script tags and that every referenced file exists in `bundles/frontend/`.

`scripts/shells/sweep.cjs <base> <user> <password> <route>...` opens routes in headless chromium and prints the page text, page errors, console error count and failed requests.

## shells added from `har/shells-new/` (2026-11-22)

| shell | entrypoint | browser result |
| --- | --- | --- |
| `agent-manager` | `agent-manager-app` | renders "Agent Manager Beta" and the agent table frame with zero console errors; `server/data/agent-manager-queries.json` answers the `AllAgentsTableQuery` and `CreatedByFilterPrincipalQuery` persisted queries, so the earlier `PersistedQueryNotFound` is gone |
| `blacksmith-app` | `blacksmith-app` | renders "Prepare your data" and the deprecation banner |
| `fforms` | `fforms` | `/workspace/fforms` redirects to `create-form/new` and renders the save dialog, then the "Create a new form" wizard; `GET /permissions/v1` answers 200 (the one `Failed to load form creation permissions` console error on first load is the request aborted by the client's own `location.replace` redirect). creating a form works through `/forms/v1/create` and the editor opens. see [fforms](../services/fforms.md) |
| `flow-capture` | `flow-capture` | renders the Flow Capture landing page |
| `mcp-hub-app` | `mcp-hub-app` | renders the MCP Hub welcome page |
| `preview-app` | `preview-app` | header and sidebar only, main area blank, no error and no app-specific request fires; the bare `/workspace/preview-app` route is a client-router gap like `templates`, `aip` and `quiver` in `docs/reference/screen-coverage.md`, not a missing backend call |
| `report` | `report` | the bare `/workspace/report` route shows the client router's own "Page not found" (it only has document-rid routes, by design); opening a document rid (e.g. `/workspace/report/ri.report.main.report...`) now renders the full report with zero console errors, fixed by `server/services/gatekeeper.ts` granting `report:view`/`report:edit` so the compass "private"/"Request access" gate no longer blocks owners |
| `symbols-management-app` | `symbols-management-app` | renders successfully with empty stubbed map-rendering-service endpoints |
| `vector` | `vector` | renders the Code Workbook landing with zero console errors; `GET /packages` and `GET /getUnpinnableCondaPackages` now answer `{packageInfos: []}` and `{specs: [], unpinnableCondaPackages: []}`, so the client's `Failed to load available packages` `forEach` crash is gone |
| `workflow-edit` | `workflow-builder-write-mode` | renders "Workflow Builder" and the empty-state ("No workflows found", "New workflow") with zero console errors |

`agent-studio-app`, `map-layer-app` and `templates` already had shells and are not rebuilt.

`har/shells-new/data-integration.html` and `targetWorkbench.html` are byte-identical copies of the Compass "Page not found" page (`x-workspace-current-application-name` is `not-an-app`, no scripts, no manifests), so neither app has a shell and both stay on the compass fallback. see [target-workbench.md](../apps/target-workbench.md).

`server/test/app-shells.test.ts` boots all 13 captured shells in one test: the 11 with a shell are served at `/workspace/<slug>/` with the right `<base>` and `x-workspace-current-application-name`, and `data-integration` and `targetWorkbench` are asserted to have no shell file.
