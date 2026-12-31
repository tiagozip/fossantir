# AI FDE region operations

`/ai-fde/api/regions/v1/{documentRid}` delegates to the Fusion region store. Region creation, row updates, and column synchronization persist the document in PostgreSQL and mirror rows into the sheet. `POST .../upsert` accepts `{rows:[{keyColId,keyValue?,columnsById}]}` and returns `{rowIds}`; each cell is a `cellValue` wrapping a typed scalar. An existing key updates its row without changing its row ID. `POST .../rows` filters by `{rowIds}`, `POST .../rows/all` returns all rows, and `POST .../sync-region/{regionId}` optionally adds requested `columnNames` and returns `{region}`. The Fusion legacy single-row upsert remains supported.

The Conjure bridge service is `RegionsServiceV1`; both the `/ai-fde/api` and `/fusion/api` bases read the same document. Tested in `server/test/ops-034-regions.test.ts`.

The contract test covers all ten region operations with explicit Conjure paths and successful status assertions, including append, filter by key (matching and missing values), update by row ID, and column changes that preserve existing rows. Synchronization adds a new column and a subsequent GET verifies it. Traced writes show PostgreSQL work; reads access the shared Fusion document state.
