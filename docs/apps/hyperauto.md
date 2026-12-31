# hyperauto

shell `server/shells/hyperauto.html`, route `/workspace/hyperauto`.

## backend
[HyperAuto](../services/hyperauto.md) stores integrations in PostgreSQL and materializes datasets, extracts and an Eddie pipeline when an integration is created. The list reads those stored integrations through `/hyperauto/api`.

## rendering
the route renders. re-verified 2026-11-26 with a headless chromium load of `/workspace/hyperauto` after signing in: the client redirects to `/workspace/hyperauto/pipeline` and shows the "HyperAuto Pipelines" card with its empty state, backed by `POST /hyperauto/api/integrations`. clicking "Create pipeline" opens `/workspace/hyperauto/create` with the source picker, which calls the gateway `SourceConfigQuery`. the server logged zero `[stub]` calls for either screen.

chunks `79fd3fec...js`, `7962743c...js` and `05fd2ebf...js` are absent from the corpus (`docs/reference/unfetchable-chunks.json`) and still 404, but the list and create screens load without them. an earlier note said they blocked the whole app. that was wrong, because the check ran without a session and only reached the login page. they probably belong to the pipeline detail or walkthrough screens, which i couldn't check without a real Data Connection source.
## workspace chrome chunks
the route used to 404 on chunks `86019`, `92582` and `96855`, the shared workspace chrome chunks (notifications, AIP Assist, application portal). they are rebuilt from donor modules by `scripts/shell-chunks/build-chunks.cjs hyperauto` with the artifacts app as the donor family, written to `patches/hyperauto/` and wired in `server/lib/shell-chunks.ts`. `96855` contributes no modules and is an empty push. the entry `832839` has no donor, but its chunk `88525` ships in the corpus, so nothing is missing.

## home screen
`/workspace/hyperauto` renders the shipped "HyperAuto Pipelines" card. The client sends `POST /hyperauto/api/integrations` with `{}` and reads `integrations` from the response. No route id is required. An empty database shows the app's own empty state. On 2026-11-27, creating `Warehouse Orders Sweep` with one included `VBAK` table through `POST /hyperauto/api/integration` made the list render `Warehouse Orders Sweep / 1 syncs`. The browser's list request returned 200 with that record. Both the empty and populated sweeps had no chunk 404s, console or page errors, failed requests or `[stub]` calls. This verifies the home screen, not the create or detail screens.
