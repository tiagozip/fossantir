# import pipeline

These scripts captured the client bundles from a Foundry enrollment and turned them into the shards in `dist/`. The corpus is complete. See `docs/guides/recon.md`. Nothing here needs to run again, so nothing here needs to run again for normal development. Set `FOUNDRY_HOST` to the origin host name before running any of them.

## order

1. `pull-bundles.ts` downloads bundles by content hash into `bundles/frontend/`. It reads `PLTCORP_TOKEN` from the environment and writes its state under `har/`. It routes requests through public proxy lists, so run it from a box you can afford to get flagged.
2. `discover-all.ts` scans the bundles that exist for sha256 references to files that are missing, and writes the list to `har/missing-all.json`. Run it from the repo root, because its paths are relative to the working directory.
3. `fetch-list.ts` takes a list of candidate files as its argument and downloads the ones not yet present into `bundles/frontend/`. It reads its token from `har/.token`. Run it from the repo root.
4. `../pack-duckdb.ts` packs `bundles/frontend/` into `dist/foundry-bundles-*.duckdb` shards, keyed on sha256.
5. `../unpack-duckdb.ts` reverses step 4 and rebuilds `bundles/frontend/` for the dev server. Every agent starts here.

## notes

- Steps 1 to 3 talk to the Foundry origin. Do not run them unless the corpus changes.
- `pack-duckdb.ts` and `unpack-duckdb.ts` stay in `scripts/` because `AGENTS.md` documents that path.
- `scripts/discover-chunks.ts` and `scripts/har-extract.ts` are not part of this pipeline and stay where they are.
