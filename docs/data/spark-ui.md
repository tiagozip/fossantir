# spark-ui

`sparkUi` maps to `/spark-ui` in `docs/reference/endpoints.json`. no Spark UI Conjure methods, URL literals, or captured responses were found in the local JavaScript corpus. this is an inferred Spark-style REST fallback, not a verified Foundry contract.

- `GET /api/v1/applications` returns an empty array. this route uses an array rather than a Conjure page.
- `GET /api/v1/applications/{applicationId}` and its descendants return 404 with `errorCode: NOT_FOUND` and `errorName: SparkUi:ApplicationNotFound`.

other methods and paths fall through. there are no Spark applications in the shared store and this handler does not invent running jobs from datasets or transactions. it does not launch Spark, provide Spark UI HTML, or implement application writes. browser compatibility remains unverified.

validation used curl against `PORT=5421 bun run server/index.ts`. startup reported 108 services with no router skip lines. Biome passed. empty application listing and missing application paths returned the expected responses.
