# data-integration

`/workspace/data-integration` is a retired app. the captured shell `har/shells-new/data-integration.html` is the Compass "Page not found" page (`x-workspace-current-application-name` is `not-an-app`, no scripts), so there is no app to serve.

the bundles still build deep links under that prefix: `/workspace/data-integration/job-tracker/builds/<rid>` (build links from dataset, pipeline and inference components), `/workspace/data-integration/builder/<rid>` (cipher quick preview) and `/workspace/data-integration/code[/repos/<rid>/commits/<sha>]` (library hints, commit links). all three targets are live apps here.

`server/lib/legacy-route.ts` maps those three prefixes to `/workspace/job-tracker`, `/workspace/builder` and `/workspace/code` with a 302 that keeps the rest of the path and the query string. `server/index.ts` calls it before shell selection. any other path under the prefix still falls back to the Compass shell and its "Page not found" screen. tests: `server/test/legacy-route.test.ts`. browser check: all three links land on the job tracker, builder and code screens.
