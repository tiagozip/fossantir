# apps-promotion

`appsPromotionApi` maps to `/apps-promotion-server/api` in `docs/reference/endpoints.json`.

this is a bounded compatibility handler, not a verified Conjure port. GET at the base path returns `{values: [], nextPageToken: null}`. other paths return HTTP 404 with `errorCode: "NOT_FOUND"` and `errorName: "AppsPromotionService:PromotionNotFound"`. these shapes follow the worker task's fallback convention, not a captured service response.

searches of every JavaScript bundle found no direct endpoint-key reference or Conjure call table for this service. no matching captured response exists. the promotion editor uses GraphQL mutations including `promoteResource` instead. those belong to the existing GraphQL gateway, which this task excludes.

there are no verified write routes, so this handler creates no records or export jobs and does not fabricate shared-store data. direct service contracts and a browser workflow remain unverified.

a test suite verifies the base GET and 404 fallback behavior.
