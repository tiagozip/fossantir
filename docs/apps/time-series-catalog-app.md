# time series catalog app

Route: `/workspace/time-series-catalog-app`. Shell: `server/shells/time-series-catalog-app.html`. Webpack global: `foundryTimeSeriesCatalogAppJsonpFunction`, runtime `dc799ad9...`. Test: `server/test/time-series-catalog-app.test.ts`.

The bare route is the app's home: tabs for time series syncs, object types and derived series, plus the "Create and manage time series" help panel. A 2026-11-27 sweep on port 7425 showed 0 chunk 404s, 0 console errors and 0 stubbed calls.

## rebuilt chunks

Six lazy chunks were never captured. They are rebuilt by `scripts/shell-chunks/build-chunks.cjs time-series-catalog-app` (donor family `foundryHyperautoAppJsonpFunction`) and served from `patches/time-series-catalog-app/` through `server/lib/shell-chunks.ts`.

| chunk | hash | entry module |
| --- | --- | --- |
| 3022 | `d9a4cf23...` | 758788, 847295 |
| 53707 | `45e2bec1...` | 512103 |
| 54748 | `9e450675...` | 798787, `WalkthroughEntryInternal` |
| 70281 | `7dbd67e5...` | 186883, 204377 |
| 78157 | `3f763d1d...` | 629750, 951689 |
| 96855 | `680dd7fc...` | 629750, empty push |

Entry 204377 has no donor anywhere in the corpus. Its group shares chunk 70281 with 186883, and no file in that group 404s, but module 204377 itself is never defined. Nothing on the home screen imports it during the sweep.

The 78157 donor includes a `@foundry/wizard` SLS asset module that requires a webpack external. The builder rewrites that require to the app's own external, module `437979` (`window.__timeSeriesCatalogAppSlsAssetVariables`).

## data

- `TimeSeriesObjectTypeCount` (graphql-gateway) ships with a hash that is shared with `TimeSeriesCompassResourceCounts`, so the gateway could not resolve it and the client logged `PersistedQueryNotFound`. The query text is now in the gateway's manifest and resolves by name against the real `objectTypesV2` resolver.
- `TimeSeriesCompassResourceCounts` resolves through the existing `resourceAggregation` resolver over Compass.
- The derived series catalog is `server/services/time-series-catalog.ts`, see `docs/data/time-series-catalog.md`.

## not covered

- `TimeSeriesSyncServiceV3` is still unmounted. The home screen makes no sync calls, and the response shapes of most sync methods have no in-bundle reader.
