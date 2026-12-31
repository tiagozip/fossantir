# link

`/workspace/link` is not a standalone frontend app in the shipped corpus.

The only bundle hit is in `64a90e9a63f74e63de134429ae266ad348cf71d317e1f712c9dcbb1ee82e8c61.js`, inside a property/column picker that supports URL-valued columns. When `showUrlLink` is enabled, the picker creates a URL content value with `href: "/workspace/link"` and display label `link`. That value is a default placeholder for a user-editable URL field, not an application route or backend service contract.

There is no `link.html` shell, no `/workspace/link` entry in the application route table and no Link-specific Conjure service prefix in the bundles. Opening `/workspace/link` therefore falls through to the Compass shell, which renders its built-in `404: Page not found` state.

## verification

Headless Chromium on port 6360 logged in with `POST /login/password`, opened `/workspace/link` and reached a 200 HTML shell at the same URL. The body contained the global workspace sidebar and `404: Page not found`; there were no page errors, console errors or server `[stub]` lines. The only failed browser requests were aborted GraphQL bulk requests caused by page teardown after the check.

`server/test/link-route.test.ts` covers the same routing behavior and verifies the route is a missing page rather than a dedicated app shell.

## redirect

since 2026-11-26 `server/index.ts` lists `/workspace/link` in `APP_INDEX_REDIRECTS` and sends it to `/workspace/compass/home`, so the placeholder url lands on the files home instead of the Compass 404. a headless chromium check on port 6407 saw the 302 and the rendered home, and `server/test/link-route.test.ts` checks the final url.
