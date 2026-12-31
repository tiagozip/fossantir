# machinery

`machineryApi` uses `/machinery/api`. the local bundles `1c0f006df60781e3bafc8d57076c84e425919152d75ed6aab2e89d47a10dd796.js` and `984161a4a0a038d6f7f701451066bd57b6e11d62695182ae5b5c09ad4063cb5c.js` contain the four `MachineryProcessServiceV2` contracts, the legacy `MachineryProcessService` and `MachineryEditsHistoryMaterializationService`. no machinery capture exists.

| method | path | behavior |
| --- | --- | --- |
| POST | `/v2/process/create` | creates a process with the supplied tagged `definition` |
| GET | `/v2/process/{rid}/latest` | returns the latest definition for optional `branchRid` |
| POST | `/v2/process/{rid}/update` | appends a definition and checks optional `expectedVersion` |
| POST | `/v2/process/rollback` | copies a historical definition into a new version |
| POST | `/process/create` | legacy create, same storage as v2 on `master` |
| GET, POST | `/process/{rid}` | legacy read of the latest `master` version and update |
| POST | `/machinery-edits-history/create` | returns a fresh `{rid}` for a materialization under an existing `parentRid` |

the client reads `definition.type`, `definition.v1` or `definition.v2`, `metadata.rid`, and `metadata.version`. it saves `{expectedVersion, definition}`. the branch wrapper reads `versionLocator: {type: "latestOnBranch", latestOnBranch: branchRid}` on create and update. these shapes come from client code.

create returns `rid`, `definition`, and `metadata`. versions start at zero and increase on updates and rollback. creation metadata uses the shared store user and clock. the parent comes from `folderRid` or `parentRid` and defaults to Home, and a missing parent is a 404. create inserts a `machinery-process` resource into Compass under that parent, and a sibling with the same name returns 409. the history of every branch is stored in the `kv` table (`machinery/processes`), so processes survive restarts. update and rollback touch the Compass resource's `updatedAt`. the GraphQL gateway maps the resource to the `MACHINERY_PROCESS` type with typename `MachineryProcess`, opening at `/workspace/machinery-app/process/view/<rid>`, and answers `permissions.canEdit` for `MachineryResourceHeaderQuery`.

rollback accepts `rid` or `processRid`, and `version` or `targetVersion`. those field aliases and the create response are local choices because the corpus contains the bridge declarations without a consuming create or rollback call. rollback and update return the resulting definition and metadata. an omitted branch selects `master`. unknown processes and branches return `Machinery:MachineryProcessNotFoundV2`, which is the error name the client checks to fall back from a branch to the default branch. unknown versions and parents return `MachineryProcessServiceV2:*NotFound`. version conflicts return 409 and malformed definitions return 400. unknown routes fall through.

`server/test/machinery.test.ts` covers create, duplicates, update, stale versions, rollback, latest, not-found, the legacy endpoints, materialization and the header query.

## home screen

the home route `/workspace/machinery-app` lazy-loads chunk `92449` (`fc2fb9f00da214dc4194c056a3f4930a712e06ada156a9782ee8f6c43e1e62be.js`) and binds module `402832`, export `MachineryHome`. no bundle in the corpus defines that module, so `patches/machinery-app/92449.js` registers a hand-written `MachineryHome` built from the shipped React (`222255`) and Blueprint (`102227`) modules, wired by `server/lib/machinery-app-chunks.ts`. it lists up to 500 `machinery-process` resources through `POST /compass/api/search` with `{filter: {type: "machinery-process"}}`, sorted by last modified, with a name filter, and links each row to `/process/view/<rid>`. its "New process" dialog calls `POST /machinery/api/v2/process/create` with an empty v2 definition under Home and refreshes the list. the layout is a local choice, since the real component is not in the corpus.

the shell chrome chunks `52499`, `96855` (Notifications), `64172`, `88525` (AIP Assist) and `92582` (the AIP Assist wrapper) are rebuilt by `scripts/shell-chunks/build-chunks.cjs machinery-app`, see [shell-chunks.md](../guides/shell-chunks.md). `scripts/shell-chunks/verify.cjs` passes with both panels mounting.

a 2026-11-27 browser check on a fresh database saw the home empty state, created `Review workflow` through the dialog (HTTP 200), and found the new row by name and resource RID after reload. filtering hid and restored the row as expected. `scripts/shells/sweep.cjs` on the populated home showed the process name and timestamps, with zero chunk 404s, console or page errors, stub calls, or failed responses. no seed or ID route is needed for the home screen.

the other screens still cannot render. every lazy chunk behind the create, view, edit, process and installation routes (for example `4240a856b2a363c13d59b62207f204c0e740273462c9e81228df1721a155096a.js` and `5f5c7faa219ee148ca66a1c03bc7b257475a887106d9c62c171ddf4c3976e172.js`) is absent from `bundles/frontend` and from the `dist` shards. the legacy `/process/<rid>` route also throws `Cannot read properties of null (reading 'includes')` from the save button when `resourceMetadata.path` is null, which happens for rids that are not in Compass. registered processes return a path.

the Autopilot workbench endpoints under `/autopilot` and `/autopilot-edits-history-analysis` are in the same module and documented in [aip-autopilot.md](aip-autopilot.md). unlike processes they are stored in the `kv` table and registered in Compass.
