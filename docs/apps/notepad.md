# notepad

`server/services/notepad.ts` owns the HTTP service, Yjs documents, checkpoints, print settings, templates, and collaboration sockets. documents and Compass resources are backed by the kv store. the seed document is `ri.notepad.main.notepad.welcome`.

## port to current main

ported the missing work from `todo/port-notepad` onto current main. the gateway keeps main's permission and metadata resolvers, and the server keeps the shared WebSocket dispatcher and comments subscription handler. document-v2 conversion still supports main's paragraph document format and rejects unsupported blocks. the editor uses the Yjs schema independently of that conversion API.

## collaboration contract

`GET /notepad/ws/notepad-yjs-collaboration?clientId=...&notepadRid=...` upgrades to a WebSocket. `server/index.ts` has a small upgrade hook and delegates its socket callbacks to this service. the socket sends:

```
{
  "type": "initialDocument",
  "initialDocument": {
    "document": { "document": "base64 Yjs update" },
    "pendingChanges": [],
    "documentSchemaVersion": "SLATE_YJS_CORE_1_0_2"
  }
}
```

the Yjs root is `document.get("content", Y.XmlText)`. `@slate-yjs/core` 1.0.2 converts between Slate nodes and that root, matching the client's schema version. a `pingMessage` receives a `pongMessage` with `message: "PONG"`.

`POST /notepad/api/notepad/{rid}/applyDocumentUpdates` accepts `{ updates: string[], updateId, source, documentSchemaVersion }`. the handler validates all binary updates in a temporary document before changing the stored document, updates its Slate JSON contents, and broadcasts a `documentUpdates` message to connected peers including the sender. the broadcast carries `updateId`, `updates`, and `documentSchemaVersion`; the client uses it to acknowledge pending writes. locked documents reject writes with 403.

### presence, cursors and state-vector reconciliation

the client-to-server union (`403954` in `f129fc0a...`) is `documentUpdates | userSelectionUpdate | latestClientDocumentStateVector | pingMessage | migrationAckMessage`; the server-to-client union (`308511`) adds `collaboratorsUpdated`, `checkpointsUpdated`, `latestServerDocumentStateVector`, `lockNotepadMessage`, migration messages and `dsvMismatchMessage`.

- each socket records the authenticated user id at upgrade time (`notepadSocketData` reads `currentUser()`). on open, close and every changed `userSelectionUpdate { selection }`, every peer receives `{ type: "collaboratorsUpdated", collaboratorsUpdated: { collaborators: [userId...], selections: { [userId]: selectionJson } } }`. `selection` is the client's own JSON string `{"anchor":{"path":[...]}}`, which the client `JSON.parse`s per user and uses for the toolbar collaborator bar and the per-block active-user avatars (`slate-rich-text-editor__indicator-wrapper`).
- every 120 s the client sends `latestClientDocumentStateVector { stateVector, documentHash2, source }`. `documentHash2` is md5 hex of a V1 delete-set plus state-vector encoding, both sorted by descending client id (`Sa` in `7ae6d054...`); `documentHash2()` in the service reproduces it byte for byte (checked against a live browser frame). when the hashes differ the server sends the missing `Y.encodeStateAsUpdate(doc, clientVector)` as a `documentUpdates` frame, then `latestServerDocumentStateVector { stateVector, documentHash2 }`, which makes the client push its own missing diff through `applyDocumentUpdates`. matching hashes get no reply.
- saving a checkpoint broadcasts `checkpointsUpdated`, which refreshes the version list in other tabs.

`scripts/notepad/collaboration.cjs` (env `FOSSANTIR_URL`, `FOSSANTIR_ADMIN_PASSWORD`, `PLAYWRIGHT_PATH`) opens one document as admin and as a second user, asserts the active-user avatar on the block the other user selected, drops the `documentUpdates` frames for one edit through `routeWebSocket`, advances the page clock past the 120 s tick and asserts that the edit arrives through reconciliation, then asserts the avatar clears when the peer leaves.

## HTTP and GraphQL shapes

all HTTP paths below are relative to `/notepad/api`.

| method | path | behavior |
| --- | --- | --- |
| PUT | `/notepad/createNotepadTemplate`, `/notepad/createAutosavedNotepadTemplate[V2]` | creates a notepad template |
| GET | `/notepad/template/{rid}` | returns template metadata |
| POST | `/notepad/template/{rid}/load` | returns `{ contents }` of the template draft |
| PUT | `/notepad/publishTemplate/{rid}` | publishes a version with `{ notepadContentVersion, versionName, templatePublishVersion, templateParameters }` |
| GET | `/notepad/publishedTemplates/{rid}` | returns published versions |
| PUT | `/notepad/template/updateTemplateParameters` | saves `{ notepadTemplateRid, templateParameters, version }` and bumps the version |
| POST | `/notepad/template/{rid}/copy` | duplicates the template |
| PUT | `/notepad/template/generateNotepadFromTemplate/v3` | generates a new document from `{ templatePublishVersion: { specifiedVersion: 1, type: "specifiedVersion" } }` |
| PUT | `/notepad/template/generateTemporaryNotepadFromTemplate/v2` | creates a temporary document and returns its ID `ri.notepad.main.temporary-notepad.*` |
| GET | `/temp-notepad/{rid}` | returns `{ contents, settings }` for a temporary document |
| PUT | `/notepad/createCompassNotepad`, `/notepad/createAutosavedCompassNotepad` | accepts `notepadName`, `parentRid`, and optional Slate JSON `contents`; returns `{ createdNotepadRid }` |
| PUT | `/notepad/createCompassNotepadFromMarkdown` | creates paragraphs for each input line |
| GET | `/notepad/{rid}` | returns metadata and JSON-string `contents` |
| GET | `/notepad/metadata/{rid}` | returns `rid`, `name`, `isLocked`, and `collaborationType: "YJS"` |
| GET, PUT | `/notepad/settings/{rid}` | PUT reads `{ notepadRid, settings: { printOptions } }`; HTTP `pageSize` is `{ type: "preset", preset: "LETTER" }` |
| GET | `/notepad/{rid}/documentSchemaVersion` | returns `"SLATE_YJS_CORE_1_0_2"` |
| PUT | `/notepad/getCompatibleDocumentSchemaVersions` | returns compatible legacy and Yjs schema versions, filtered by `targetDocumentSchemaVersion` when present |
| POST | `/notepad/convertContent` | returns the content string directly |
| POST | `/notepad/document/migration` | records the requested whole-document schema version |
| GET, PUT, DELETE | `/notepad/config/namespace/{namespace}` and `/defaults/{namespace}` | stores and reads namespace config payloads |
| POST | `/notepad/export/word`, GET `/notepad/export/word/status/{jobRid}`, GET `/notepad/export/word/{jobRid}` | submit returns the job rid as a bare JSON string (the client passes the response straight into the status path and renders it in error messages); status returns `{ status: "COMPLETED", ... }`; download returns a real DOCX package (built in `server/lib/notepad-export.ts`) with the notepad name as a Heading1 title, heading blocks mapped to Heading1 to Heading3 styles, and bold, italic and underline runs kept |
| PUT | `/notepad/render/{rid}` | PDF export. takes `{ renderOptions }` and returns a bare `ri.resource-renderer.main.preview.*` rid; the client polls `GET /resource-renderer/api/render/{previewRid}/status` and downloads `/render/{previewRid}/download`, served by `submitPreview` in `resource-renderer.ts`, which stores an A4 PDF from `writePdf` with Helvetica text, bold headings, word wrap and page breaks |
| POST | `/uploadMedia` | takes `{ notepadRid, snapshots: { [id]: { dataUriPrefix, snapshotImage } } }` and returns `{ snapshots: { [id]: snapshotRid } }` |
| PUT | `/snapshot` | takes `{ snapshots: { [id]: { notepadRid, sourceRid, backingRids, snapshotContent: { snapshotImage, dataUriPrefix } } } }` and returns `{ snapshots: { [id]: snapshotRid } }` |
| GET | `/snapshot/{rid}` | returns `{ snapshotContent, createdAt, notepadRid, sourceRid }`, 404 when unknown |
| POST | `/snapshot/copyWithNewParent` | takes `{ snapshots: { [id]: rid }, notepadRid, backingRids, snapshotsType }` and returns the copied rids under the same ids, skipping unknown rids |
| GET | `/notepad-versions/{rid}` | returns checkpoint metadata |
| PUT | `/notepad/{rid}/notepad-version` | stores `newContents`, `versionName`, `versionType`, and `isEndorsedVersion`; updates the live Yjs document when the contents change |
| GET | `/notepad/{rid}/{version}` | returns that checkpoint's content string |
| POST | `/notepad/revert-to-version` | accepts `{ notepadRid, version }`, restores the checkpoint and broadcasts a Yjs update |
| POST | `/notepad/{rid}/lock`, `/notepad/{rid}/unlock` | changes lock state and notifies connected clients |
| POST | `/notepad/{rid}/copy` | creates an independent document with copied contents |
| POST | `/notepad/{rid}/text` | returns plain text as a JSON string |

`notepad(rid:)` and `resourceMetadata.resource` expose the same Notepad identity and state. GraphQL print options use the preset string and uppercase page-number format. GraphQL versions contain `values` with `version`, `name`, `type`, `isEndorsed`, and `created: { time, user }`. `lockNotepad` and `unlockNotepad` mutations change the same state as HTTP.

`server/data/notepad-queries.json` contains 13 missing query definitions and one hash-specific variant extracted from the client. the gateway uses them for the landing page, template views, and document views. the shared name-validation resolver now checks sibling names, so the create dialog no longer mistakes a missing `childNameValid` field for denied permission. main already preserves explicit null nested fields, which disabled page numbering requires. recent entries use `RecentWithTimestamp`, matching the client's fragment. main's existing Multipass search handler returns `{ values: [{ user }], nextPageToken }` for the editor's mention suggestions.

## checks and remaining gaps

`bun test server/test` passes all 328 tests. `npx biome lint` passes on the changed code.

headless Playwright uses `chromium.launch()` on port 5511 with the chunk fetch enabled. the baseline no longer reproduced the iterator exception, but it opened the welcome document as an empty paragraph. the port restores initial contents, saves browser edits, and reloads them through the unmodified client. no new console errors occurred. the existing unload permissions-policy messages remain.

the client contract is in `363455e0cd802f75f4b185e639336c9f2c4a5c48192a67b08287b6b5072edb37.js`, which defines `POST /notepad/{notepadRid}/applyDocumentUpdates`. bundle `7ae6d0545f0b8ed925e0c8eac65c57c404b877373c8d8011b765f02db1af7610.js` handles `initialDocument.document.document`, acknowledges update identifiers, and selects the Slate Yjs schema version. the browser check is `scripts/notepad-port/browser.cjs` and requires Playwright.

state is now persisted in duckdb under the `notepad` and `notepad-template` kv namespaces. template creation, parameter configuration, publishing, copying, and generation all work via REST and graphql. Version HTTP reads accept `pageToken` and `pageSize` and return `{ values, nextPageToken }` when paging is requested. whole-document schema migration records the target schema so historical-version loading can converge on the current Yjs schema. automation still records completion jobs only.

## widgets

the toolbar "Widget" button opens a picker with two groups. INLINE MENTION: Command, Current Date, Foundry Resource Link, LaTeX, Object Property. EMBED: Contour Chart, Horizontal rule, Image, Map, Object Card, Object Media Preview, Object Property Markdown Editor, Page break, Quiver Analysis Chart, Quiver Dashboard Chart, Solution Designer Diagram, Table, Vertex Graph. each one was inserted headlessly into a fresh document and read back through `GET /notepad/{rid}`. all of them save through `applyDocumentUpdates`; the stored `custom-section` types include `commands-plugin`, `date-plugin`, `latex-plugin`, `vortex-section-plugin` (Map), `inline-object-mention-custom-section-plugin` and `stored-image-custom-section-plugin`. Object Property, Object Media Preview and Object Property Markdown Editor go through the "Select object" dialog (Customer, Maya Okafor); Foundry Resource Link through "Select resource".

Image upload used to return `{ mediaRid, rid }`, which the client ignored because it reads `response.snapshots[id]`. upload and widget snapshots now persist in the `notepad-snapshot` kv namespace (see the table above); an uploaded image stores a `snapshotRid`, renders, and survives reload.

client-side gaps, not API failures: some widgets cannot finish rendering because their content-addressed chunks are missing from `bundles/frontend`: `6295a334…` (LaTeX, which then throws minified React error #130), `766af221….css`, `c8e37e15…`, `36242951…`, `4623c459…` (Map, Contour, Quiver, Vertex Graph, Solution Designer) and `3476c903…` (Object Property rendering). Command also requests an external `vertex.svg` icon from the original Foundry host. the nodes still insert and save.

## marketplace examples

the notepad home renders an `ExamplePreviewGroup` with `includeExamplesFromApps: ["notepad"]` and entrypoint `notepad-splash-page-card`, which searches the reference remote store for products tagged `SPLASH_PAGE: notepad`. `server/services/marketplace-data.ts` ships `notepad-customer-briefing` in `remoteProducts` with that tag. `InstallPackage` gained an optional `notepads: { name, contents }[]`; `install()` in `marketplace-install.ts` creates each one in the new project through `createNotepad` from the notepad service, and the product lists them as `NOTEPAD` compass-resource output shapes.

the recent-installations popover runs `InstallationJobDetailsQuery`, which reads `associatedInstallations` and `granularJobDetails.installationShapeStatuses[].shapeStatuses.finished.builds`. `marketplaceInstallationJob` in the gateway used to return only `installations`, so the popover listed nothing and then crashed on `flatMap` of undefined; it now returns both fields.

`scripts/notepad/examples.cjs` (env `FOSSANTIR_URL`, `FOSSANTIR_ADMIN_PASSWORD`, `PLAYWRIGHT_PATH`) clicks the card, opens the example dialog, installs into a new project, asserts "Installation complete" in the recent-installations popover, then opens the installed notepad and checks its heading and list. `GET /block-set-installation/{rid}/resolved-shapes` and the automation-settings PUT are mocked to return empty resolutions and disabled auto-upgrades, satisfying the client completely.

## screen sweep

with the server's chunk fetch off, a headless pass over `/workspace/notepad` covers the home page (create cards, recents, reference examples), the document view, every File / View / Help / Actions menu entry, Share, version history, print mode, the DOCX and PDF exports, which carry text and formatting but leave widgets out, save as template (opens `view-template/...`), new from template, add tags, move to trash, the automations page, lock or unlock widget data and the widget picker. it logs no page errors and no `[stub]` calls on notepad paths. the sweep found two bugs, now fixed: Word export submit returned `{ jobRid, rid, status }`, so the client polled `/status/[object Object]` and crashed with React error #31; and `PUT /notepad/render/{rid}` was a stub, so PDF export failed with "Unable to export document".

## object-card branch port

ported the missing changes from `todo/notepad-objects`. main already has stored Slate contents, Yjs initialization, merged reconnect state, REST synchronization, and copying through `@slate-yjs/core`. kept that implementation and its `SLATE_YJS_CORE_1_0_2` schema, locked-document checks, update validation, checkpoints, and shared comments socket handler. the source branch's handwritten converter and older dependency manifest were superseded by this code. no duplicate declarations were added.

added the missing Compass linked-items array and search feature-check response. the client contracts appear in bundles `877d6f0f413e8efb0ebeb818ff3cf8571090095e4eadb3b3810b452945fa36d2.js` and `363455e0cd802f75f4b185e639336c9f2c4a5c48192a67b08287b6b5072edb37.js`. object cards use `custom-section` nodes with `config.sectionTypeId` set to `rich-text-editor.section.v1.object-custom-section-plugin`; `sectionConfig` contains `version: 0` and `config.objectId`. main preserves those attributes through its Yjs conversion.

headless Playwright with `chromium.launch()` on port 5581 confirmed that the baseline already inserts, autosaves, reloads, and copies Maya Okafor's object card with initial text. the baseline failed the linked-items assertion because it returned `{}`. after the port, `bun scripts/notepad/verify.ts` passes the card, copy, markdown, reload, linked-items, and feature-check assertions with no new console errors. the script requires Playwright and uses port 5581. existing unload-policy diagnostics remain.

`bun test server/test` passes all 347 tests (including the new template and persistence tests). `npx biome lint` passes for both changed service files and the browser script. Linked-item writes now persist through `updateNotepadLinks`, and `/foundry-search/api/notepad/v0/search` plus `/semanticSearch` return matching notepad resources. document-v2 conversion keeps paragraph, heading, flat-list and unknown Slate blocks round-trippable instead of rejecting them.

re-checked on 2026-11-26 with headless chromium-headless-shell and an admin session: `/workspace/notepad` loads with no stubbed calls and no 404s. "Blank document" then Save creates `ri.notepad.main.notepad.<uuid>`, opens `/workspace/notepad/view/<rid>` and accepts typed text, and the server logged no `[stub]` line for the whole flow.
