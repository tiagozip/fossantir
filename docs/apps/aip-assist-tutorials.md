# aip-assist-tutorials-app

route `/workspace/walkthroughs`, shell `server/shells/walkthroughs.html`.

The app is the Walkthroughs library, floating guide panel, and walkthrough editor.

## Routes & Components

- `/workspace/walkthroughs`: Splash page (`SplashHeaderQuery`, `SplashTableQuery` with `filter.types: ["AIP_ASSIST_WALKTHROUGH"]`) listing `Recents`, `Favorites`, and `All` walkthroughs with status badges, creator/editor attribution, `View`, and `Edit` actions.
- `/workspace/walkthroughs/create-new`: Opens `SaveResourceDialogContent` (`patches/walkthroughs-save-dialog.js`), creates a walkthrough via `POST /aip-assist/api/walkthroughs`, and navigates to `/workspace/walkthroughs/edit/:walkthroughRid`.
- `/workspace/walkthroughs/edit/:walkthroughRid`: Walkthrough editor (`WalkthroughEditorQuery`, `WalkthroughMetricsContainerQuery`) with `Configuration` and `Metrics` tabs, `ResourceTitleContainer` (`patches/walkthroughs-resource-title.js`), step list/step form, `Save`, `Publish`, and `Preview` actions.
- Shared floating panel (`WalkthroughPanelWrapper`, `LoadingWalkthroughPanel`, `SelectWalkthroughPanel` in `patches/walkthroughs-select-panel.js`): Renders step-by-step guidance (`Start`, `Next`, `Previous`, `Complete`), compliance acknowledgement, and the `Select a walkthrough` list across `All`, `Recents`, and `Favorites`.

## REST Endpoints (`/aip-assist/api`)

Implemented in `server/services/aip-assist.ts` backed by `server/lib/walkthrough-store.ts`:

- `POST /aip-assist/api/walkthroughs` (`createWalkthrough`)
- `GET /aip-assist/api/walkthroughs/:walkthroughRid` (`getWalkthrough`)
- `PUT /aip-assist/api/walkthroughs/:walkthroughRid` (`updateWalkthrough`)
- `GET /aip-assist/api/walkthroughs/:walkthroughRid/metadata` (`getWalkthroughMetadata`)
- `POST /aip-assist/api/walkthroughs/bulk-metadata` (`getBulkWalkthroughMetadata`)
- `GET /aip-assist/api/walkthroughs/resource/:resourceRid` (`getWalkthroughsForResource`)
- `GET /aip-assist/api/walkthroughs/application/:appId` (`getWalkthroughsForApplication`)

## GraphQL Contract (`server/services/graphql-gateway.ts`)

- Resource kind `aip-assist-walkthrough` (`AIP_ASSIST_WALKTHROUGH`, service `aip-assist`, type `walkthrough`, typename `AipAssistWalkthrough`, `openUrl: /workspace/walkthroughs/edit/:rid`).
- Seeded walkthrough `ri.aip-assist.main.walkthrough.welcome` ("Welcome to fossantir") with two dataset/app steps.
- `AipAssistWalkthrough` fields: `defaultLocale`, `published`, `captureMetrics`, `name`, `description`, `iconV2`, `permissions { canEdit, canViewMetrics }`, `userMetric`, `metricForUser(userId)`, `aggregatedMetrics { statuses { status, count } }`, and `userMetrics(pageSize, pageToken) { results, nextPageToken }`.
- Mutations: `updateAipAssistWalkthroughMetric(request)` and `view(rid)` (`RegisterAsRecentResourceMutation`).

## Shell chunks and sweep status

The shell chrome lazy-loads `NotificationListener`, `NotificationList`, `AipAssistRefactor` and `AIPAssistWrapperInternal` from webpack chunks 91423, 96855 and 12877. The tenant answers those hashes with 503, so `scripts/shell-chunks/build-chunks.cjs walkthroughs` rebuilds them into `patches/walkthroughs/` from donor modules in the bundle corpus, and `server/lib/shell-chunks.ts` serves them. Chunk 12877 still has 12 unresolved dependency modules, which only matter once the AIP Assist panel is opened.

The sidebar walkthrough entry sends `SelectWalkthroughsForAppQuery` with hash `da8aa63d…`. The gateway used to map that hash to a hand-written query whose `userMetric` had no `status`, and the client crashed reading `userMetric.status.__typename`. `server/data/agent-manager-queries.json` now holds the client's real text for that hash, built on `WalkthroughFragment`, plus `WalkthroughsForResourceQuery`, which shares the hash.

Sweep `/workspace/walkthroughs` directly; no resource ID is needed. The port 7401 recheck found zero chunk 404s, console errors, page errors, failed responses or stubbed calls. The library defaults to `Recents`, which is empty for a fresh user. Switching to `All` shows the published `Welcome to fossantir` seed. A draft created through `POST /aip-assist/api/walkthroughs` also appeared in `All` with its `Draft` status and creator. Both the splash query and the sidebar query returned HTTP 200 through the GraphQL gateway.
