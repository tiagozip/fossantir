# io

The `s3ProxyApi` endpoint at `/io/s3/api` is listed in `docs/reference/endpoints.json` but is never called by any client application in the bundle corpus.

Because there are no requests from the client to inspect, its request and response shapes cannot be inferred. The backend registers the prefix so calls do not fall through to the generic `{}` stub; every `/io/s3/api` route currently returns a Conjure-style 404:

```json
{
  "errorCode": "NOT_FOUND",
  "errorName": "S3Proxy:EndpointNotFound"
}
```

Add real handlers here only after a client caller or another source in this repository establishes the contract.

`server/services/io-s3.ts` owns this prefix. an identical duplicate (`server/services/io.ts`, exported as `s3ProxyApi`) was removed; the router returned whichever file sorted first in `readdirSync`, which made the loser dead code.
`server/test/io.test.ts` verifies the 404 response, and a Playwright check on port 6377 logged in, opened Compass and exercised `/io/s3/api/unknown` without a generic stub line. add real handlers here only after a client caller or another source in this repository establishes the contract.
