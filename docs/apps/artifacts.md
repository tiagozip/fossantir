# artifacts app

shell `server/shells/artifacts.html`, route `/workspace/artifacts`, entity `artifacts-app` 6.558.12. backend notes are in [services/artifacts.md](../services/artifacts.md).

## routes
- `/` explore page: layout picker (conda by default) and a package search box.
- `/create?name=<name>&parent=<folder rid>` creates a repository directly when both params are valid, then opens it. without them it opens a resource selector dialog.
- `/<repository rid>` redirects to `overview`, `search` or `publish?layout=conda` depending on write access and the artifact counts.
- `/<rid>/overview`, `/<rid>/search`, `/<rid>/publish`.

## what works
`/create?name=...&parent=ri.compass.main.folder.proj-demo` creates a repository and navigates to its publish route. the repository appears in the folder listing as `artifacts-repository`, survives a server restart, and `GET /foundry-search/api/artifacts/v0/<rid>/overview` shows the counts of what was published over the rest api. checked on a fresh database and port 6333 with Playwright: `/workspace/artifacts` mounts its explore shell, the layout picker opens and can switch from Conda to Docker, and typing in `Search artifacts…` reaches the empty-results state. the remaining errors during that pass were 404s for missing frontend chunks, not server stubs.

## blocked by missing client chunks
re-verified with headless Playwright chromium (admin login, fresh db, port 6252): the explore shell mounts and works, the create call-to-action renders, and repository routes end at `An error occurred`. the webpack manifest in `9299e2bd…js` maps each chunk id below to a content hash, and every one of those hashes (except css 45107) is absent from `bundles/frontend` and the shipped shards, so the server has nothing to serve. the server side behind all of these works and is proven by `server/test/artifacts.test.ts`; the blockage is purely missing client bundles that cannot be rebuilt on the server.

the corpus does not hold these lazy chunks and they cannot be rebuilt on the server:

- the `Create artifact repository` dialog (chunk 86019, `7c07b314...js`) is fetched as soon as the app shell mounts. opening `/workspace/artifacts/create` renders the call-to-action page, but clicking `Create` cannot open the selector dialog and ends at `A network error has occurred. Please refresh the page`; the same click also asks for missing chunks 99009 (`80bab526...js`) and 31807 (`c3b04c98...js`).
- the explore page itself mounts and the layout picker plus search box work, but it still logs missing shared lazy chunks 96855 (`1859663f...js`), 34043 (`10a6e7f9...js`), 54748 (`46e82a56...js`), 53707 (`b9e3f49a...js`) and 92582 (`40cf62c3...js`). these are in `docs/reference/unfetchable-chunks.json`; they affect lazy UI decorations/error logging around the otherwise usable explore flow.
- the repository overview, publish and search tabs are permanently blocked by chunk 66743 (`e6e9d31b...js`): each route shows `An error occurred` before its body mounts. the attempted load also includes missing chunk 6325 (`04cea43e...js`) and the shared chunks listed above. the webpack manifest still maps css chunk 45107 to `1020d88b...css`, so if a future corpus supplies 66743, 45107 remains the next repository-tab asset to verify.

with the on-demand fetch configured and a valid token these load by themselves. otherwise run the rest api by hand, the service note lists the paths and a `curl -X PUT --data-binary @pkg "$host/artifacts/api/repositories/<rid>/contents/release/conda/linux-64/<file>"` publishes a conda package.
