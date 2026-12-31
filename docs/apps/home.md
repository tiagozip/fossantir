# home redirect

`/workspace/home` is not a separate workspace application in this corpus. launcher captures expose `homeUrl` as `/workspace/compass/home`, and the workspace shell environment carries the same value.

The server now redirects both `/workspace/home` and `/workspace/home/` to `/workspace/compass/home`, preserving the query string. Auth gating still runs before the redirect, so anonymous users are sent to login with the original return URL.

Verification:

- `bun test server/test/home-redirect.test.ts` covers the HTTP redirect and query-string preservation.
- headless Playwright with `chromium.launch()` on port 6356 logged in through `POST /login/password`, opened `/workspace/home`, and landed on `/workspace/compass/home` with no console errors, page errors or `[stub]` calls for the redirect path. the only `requestfailed` events were client-cancelled `net::ERR_ABORTED` GraphQL bulk requests from the Compass home screen during load; the server log had no stub entries.
