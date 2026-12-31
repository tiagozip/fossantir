# client origin config

the captured shells name a placeholder host, `foundry.example.com`, in 173 places (156 `https://`, 17 `wss://`). every one sits in the `content` attribute of the `x-workspace-*` meta tags, mainly `x-workspace-page-environment-data`, which holds the `endpoints` map of service name to absolute base url. the bundles read that map at boot, so unpatched calls go cross-origin to the placeholder host and fail.

`patches/client-config.js` is injected by `server/index.ts` before `rebrand.js` and does four things, all limited to that one host:

- rewrites the meta tag `content` attributes, `https://` and `http://` to `window.location.origin`, `wss://` and `ws://` to the matching `ws(s)` local origin. the meta tags sit before the injected script and the bundles are `defer`, so the rewrite lands before anything reads them. after load, 0 occurrences of the host remain and 139 service urls plus 17 websocket urls point at localhost.
- wraps `fetch` (string, `URL` and `Request` inputs), `XMLHttpRequest.open`, `WebSocket`, `EventSource` and `navigator.sendBeacon` so any url built outside the meta map is rewritten too.
- sets a `PALANTIR_TOKEN` placeholder on `/` if the cookie is missing or does not have three segments. the placeholder is an unsigned jwt shape with `alg: none`, a `sub` of 16 zero bytes, a `sid` of empty string, `iat`, `exp` one day later, and a `sig` segment. segments are base64 with padding stripped, because the client splits the cookie on `=`. the client throws "The PALANTIR_TOKEN cookie is not set" without a value, and warns "is not a valid JWT" for any other shape. the multipass refresh replaces the placeholder with a real session token after load.
- leaves every other host untouched.

adding a new shell needs nothing here, the same script runs on every `/workspace/*` page.
