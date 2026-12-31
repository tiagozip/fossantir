# dev-console-app

`/workspace/developer-console/` renders the Developer Console landing page ("Welcome to Developer Console", "New application") in headless chromium. checked 2026-11-22.

the page used to stay blank. the cause was the url, not a backend call. the shell's `<base href>` is `/workspace/developer-console/`, and without the trailing slash the relative bundle urls and the client router's basename did not line up, so the app mounted nothing and logged nothing. `server/index.ts` now redirects `/workspace/developer-console` to the trailing-slash form (`SLASH_ONLY_SHELLS`, shared with `agent-studio-app`, `map-layer-app` and `developer`). `server/test/developer-settings.test.ts` covers the redirect.

## Guided application creation and shell chrome chunks

`server/lib/developer-console-chunks.ts` aliases the three missing shell chrome chunks (`dac785bc...js` chunk `86019`, `dcc4956d...js` chunk `96855`, and `3e311d27...js` chunk `92582`) from `patches/compute-module/`, plus the resource title header chunks (`15692` and `76995`) from `patches/hyperauto-resource-title.js`.

It also serves `patches/developer-console/72489.js` for chunk `72489` (`49a877c2...js`), providing module `391268` (`GuidedCreateApplicationPage`). Navigating to `/workspace/developer-console/create/guided/basic-information` (or clicking **New application** on the landing page) renders the 4-step guided creation wizard (`basic-information`, `application-type`, `permissions`, `Finish & create application`), creates the application via `POST /third-party-application-service/api/applications`, registers it in `mcpThirdPartyApps` so `SearchQuery` (`b7f613a5...:SearchQuery`) returns it with full `latestVersionV3` / `firstVersion` attribution and `ResourceMarkingBadgesResource` fields, and navigates back to the Developer Console application table with zero network or console errors.

## Website hosting tab

`/workspace/developer-console/app/<rid>/hosting/general` loads the application sidebar, but the hosting page itself (`WebsiteHostingPage`, chunk `44681`, `c9adc5618981...js`) 404s because the chunk is listed in `docs/reference/unfetchable-chunks.json`. checked in a browser on 2026-11-26. the backend it would sit on exists (see `docs/services/third-party-applications.md`), and the sidebar's `website.websiteRepository.website.versionCount` GraphQL field is not resolved yet.
## Application pages and SDK generation

`/workspace/developer-console/app/<rid>/overview` and `/platform-sdk` render the sidebar (Overview, Ontology SDK, Platform SDK, MCP, Code repository, Website hosting, OAuth & restrictions and the rest) but lose their body, and `/ontology-sdk` stays on "Loading navigation links". the bodies are chunks `f3ce8d05…`, `ed92f2e3…`, `e747ff1a…`, `f4ec09f3…` and `9d029fd4…`, all in `docs/reference/unfetchable-chunks.json` (headless chromium, 2026-11-26). SDK generation therefore runs over REST at `POST /fossantir/api/osdk/sdks/generate`, and inbound oauth clients for an application are created with `POST /third-party-application-service/api/applications/<rid>/clients`. see `docs/guides/osdk.md`.

The ontology SDK, overview and platform SDK pages of an application cannot mount, because their chunks are missing from the corpus. The GraphQL operations they send (`GenerateSdkVersion`, `PublishSdkQuery`, the repository SDK version queries and the generator version query) are implemented in `server/services/osdk-sdk-graphql.ts` and covered by `server/services/osdk-sdk-graphql.test.ts`. See `docs/services/osdk-sdk-graphql.md`.

