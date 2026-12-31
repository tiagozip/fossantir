# unified search

`UnifiedSearchService` is mounted under `/ai-fde/api/unified-search` and backs the Browser organization control-panel extension (`bundles/frontend/19c4ccb3757c541101a44d77805abff2e619763f77e92a7b7cd2c9a374eb1d98.js` and `30b3ed5c7fd83454fb87e07502509a929d27f3d1965384e74d18dfac30e6850f.js`).

- `PUT /capabilities-ruleset` returns `{ versionNonce, searchers, queryRules, fieldRules, predicateRules, validationRules, fieldLocalizations }` gated by visible Compass resources.
- `PUT /inspect-query` validates a query or placeholder (`MATCH_ALL`, `QUERY_STRING`) and returns `{ versionNonce, status, inspectedQuery: { childRules, matchedRules } }`.
- `PUT /search-v2` and `PUT /custom-search-v2` filter and paginate visible Compass resources via `filterCompassResources`, with `custom-search-v2` also resolving stored feeds by `feedId`.
- `POST /create-feeds` persists a named search feed in the Postgres `kv` store (`unified-search-feeds` namespace) and returns `{ feedId }`.
