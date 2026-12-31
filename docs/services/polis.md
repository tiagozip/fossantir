# PolisService

All three operations are mounted in the existing AI-FDE handler:

- `PUT /ai-fde/api/`: search `query`, limit by `maxResults`, and rank by `centerPoint` using the shared haversine implementation.
- `PUT /ai-fde/api/reverse`: choose the nearest location to GeoJSON `point`.
- `GET /ai-fde/api/datasource/all`: list configured gazetteer source names.

Local gazetteers come from organization-scoped Polis AppConfig revisions in PostgreSQL. A gazetteer is keyed by source name under `content.gazetteers`, with a `locations` array containing `{id, locationName, country, geometry}`. Invalid coordinates are excluded. The returned search groups use `{dataSource, results}` as consumed by the unmodified map client. The inline location storage is a local extension; no upstream gazetteer or network geocoder is required, and no response capture exists. This implementation currently indexes Point geometry only.

`server/test/polis.test.ts` writes a tiny gazetteer through the real config endpoint, then asserts source discovery, text filtering, nearest ranking, result limits, reverse lookup for two points, and that resetting the configuration removes the results. All three calls show PostgreSQL state in the tracer.
