# data ingestion app

`/workspace/data-ingestion-app` serves the captured Data Connection shell from `server/shells/data-ingestion-app.html` and boots the `foundry-frontend-data-ingestion-data-integration-batch` bundle.

The route uses `server/services/magritte-coordinator.ts` for its initial source-type and extract inventory. The startup calls observed in headless Chromium are:

- `GET /magritte-coordinator/api/source-store/sources/types`
- `GET /magritte-coordinator/api/extract-store/extracts/source`
- `GET /magritte-coordinator/api/external-stack/front-end-preload-info`

Source types come from the connector registry. The extract inventory groups persisted extract RIDs by source RID; a database with no extracts returns an empty map. External stack preload returns an empty inventory locally.

## home screen

`/workspace/data-ingestion-app` redirects to `/splash`. On load the client asked for seven lazy chunks that are missing from the corpus. Six of them are workspace chrome and are rebuilt by `scripts/shell-chunks/build-chunks.cjs data-ingestion-app` from donor bundles: 91423 and 96855 (`NotificationListener` 107045 and `NotificationList` 699779), 57735 (`FavoriteSections` 622220), 54748 (walkthrough entry 981744), 53707 (walkthrough panel 922598) and 92582 (`AIPAssistWrapperInternal` 19). The donor family is `foundryHyperautoAppJsonpFunction`.

The seventh, chunk 58520, holds module 198373 (`SplashPage`), which exists in no bundle in the corpus. `patches/data-ingestion-app/58520.js` is a hand-written replacement that registers module 198373 and renders inside the app's own page layout (module 569243, tab `splash`, so the header and the Sources, Syncs, Agents and Listeners tabs stay the app's). It reuses the shipped `magritteCoordinatorApi` client factories for SourceStore (module 835627) and ExtractStoreService (189950):

- `GET /magritte-coordinator/api/source-store/sources/types` (`SourceStore.getSourcesByType`) for the connector cards.
- `GET /magritte-coordinator/api/extract-store/extracts/source` (`ExtractStoreService.getExtractsBySource`) and `POST /magritte-coordinator/api/extract-store/extracts/bulk` (`bulkGetExtracts`) for the syncs table. A row opens `/syncs/<rid>`.

With no syncs it shows an empty state with a "New source" button that goes to `/sources`. All seven chunks are mapped in `server/lib/shell-chunks.ts` and checked by `server/test/data-ingestion-app-chunks.test.ts`.

The 2026-11-27 sweep used the bare URL `/workspace/data-ingestion-app`. On a fresh database, a sync was registered through `PUT /magritte-coordinator/api/extract-store/extract/<rid>/runner`, run with `POST /magritte-coordinator/api/extract-store/extract/<rid>/run`, and read back in Chromium after a server restart. The table showed `Ingestion verification sync`, its source and output dataset RIDs, and its creation time. The connector grid showed `Inline rows` among 99 types. The inventory requests all returned 200; the sweep reported zero chunk 404s, console or page errors, failed responses, and `[stub]` calls.

This covers the splash only. The Sources and Syncs tabs and the detail routes load further lazy chunks (for example 9188 and 43586) that are still missing. Agents and Listeners were not verified.

Use `/workspace/fossantir-connections` for the local working connection UI. It is documented in `docs/data/data-layer.md` and backed by `/fossantir/api/connections`.
