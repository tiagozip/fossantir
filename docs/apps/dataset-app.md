# dataset-app

The dataset app allows users to view and interact with dataset resources.

## Routes and sweep url

the bare `/workspace/dataset` route is redirected by `APP_INDEX_REDIRECTS` in `server/index.ts` to `/workspace/dataset/preview/ri.foundry.main.dataset.flights`, because the client's `/` route only mounts `DatasetCore.App.DatasetApp.PageNotFound`.

sweep `/workspace/dataset` on a fresh database. the seeded `flights` dataset lives at `/Home/Demo Project/datasets/flights`. the preview shows its location, lineage and data health panels and reports “Showing all 3 rows” and “5 columns”. the initial load has no missing chunks, console errors, failed HTTP responses or stub calls.

`scripts/shells/verify-dataset.cjs <base> <user> <password>` opens `/workspace/dataset`, verifies that it lands on `/workspace/dataset/preview/ri.foundry.main.dataset.flights`, observes the browser's `GET /contour/api/dataset-preview/v2/<rid>/branches/master/async` response, checks the persisted fixture's field names and first row, and requires the matching row summary to be visible in the dataset app.

## File menu build item

the dataset header has a Build button, and the File menu also has a Build item between Add tags and Move to trash. the shared resource header component (`672863f0...js`) renders the File menu from the `customMenuItems` the app passes in whose category is `file`. the dataset app bundle (`982a3f82...js`) builds that array in the dataset header, and only passed the theme entries (category `Theme`).

`server/lib/dataset-app-chunks.ts` serves the dataset app bundle through a forced alias with one string replacement that appends a `{type:"button", category:"File", text:"Build"}` entry to that array. its click handler runs the same code as the header Build button, `submitBuild` for the dataset on the current branch with the fallback branches (`POST /build2/api/manager/submitBuild`), then registers the build with the monitored items plugin and shows the "Starting build…" toast with the View progress link. `server/test/dataset-app-chunks.test.ts` checks that the anchor matches the shipped bundle exactly once and that the rewrite adds the item.

if the dataset bundle is ever replaced by a new build, the anchor will stop matching and the test fails, so the item is not silently lost.
