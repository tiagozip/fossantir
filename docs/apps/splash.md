# splash

## routes checked

- `/workspace/splash` redirects client-side to `/workspace/404/` and renders the shared 404 screen.
- `/workspace/splash/vulcan` redirects client-side to `/workspace/vulcan/splash` and renders the Vulcan splash screen.

## client contract

The redirect lives in the shipped splash shell bundle, not in the server router. The shell script `bundles/frontend/14eef77ca1a4991f6b7068cdc4e2f8d07cbfcf65698373e90a1322351812b155.js` contains module `788`, which splits `window.location.pathname` and:

- redirects to `/${workspace}/${app}/splash` when a third path segment exists
- redirects to `/${workspace}/404` when it does not

That makes the bare `/workspace/splash` route a client-side dead end unless the bundle itself changes.

## browser check

A headless Playwright Chromium check against the local server on port `6343` confirmed both routes. It recorded no page errors or console errors on either route. The only failed requests were aborted GraphQL and log beacon requests during navigation teardown, with no `[stub]` server lines emitted by the splash routes themselves.

## coverage status

the coverage table lists `/workspace/splash` as needs an id, not broken, since 2026-11-26. the bare route has no view by design and sends no backend call, and `/workspace/splash/<app>` renders the app splash. a headless chromium check on 2026-11-26 on port 6408 again redirected `/workspace/splash/vulcan` to `/workspace/vulcan/splash`.
