# IcebergTableService

`/tables/api/tables/{tableRid}/iceberg/` (also exposed under `/iceberg/api`) uses the existing materialized Iceberg table store. `metadata` returns Iceberg JSON as an octet stream, as required by the client bridge. `history` returns the snapshot log; `schemas` and `snapshots` support explicit ID selection. Their JSON wrappers are inferred because no captured response or client consumer was available.

`POST branches` creates a named Iceberg snapshot reference (defaulting to the current snapshot) in a new metadata version, without changing the main snapshot. Subsequent dataset refreshes preserve named references. These are Iceberg references, not independent dataset writer branches. `server/test/iceberg-table.test.ts` exercises all five operations, checks the persisted versioned metadata location in Postgres KV, and rejects invalid IDs and reserved branch names; successful traced calls record shared Iceberg state, Postgres writes and ID filtering compute. The regression sends all five operations through the router and names their full paths so inventory test matching recognizes each one.

## Access

Every table read, refresh, branch write and delete authorizes the caller against the table's source dataset: reads need `compass:read-resource`, writes need `compass:write-resource`, and a table with no dataset falls back to its creator or an admin. Listings, the Iceberg REST catalog and table loads only show tables whose dataset the caller may read, so a table cannot leak another tenant's metadata location or snapshot history.
