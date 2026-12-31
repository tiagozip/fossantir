# dataset rollback

`POST /build2/api/rollback/rollback` accepts `outputRid`, `branch`, and a `rollbackRequest` union. `catalogDatasetRollback.newLatestTransaction` rewinds the branch to an existing committed transaction; `resetOutput` clears the committed view. Both require dataset write permission, reject branches with an open transaction, preserve other branches, and retain transaction records and files while marking displaced commits aborted. This shares the catalog's branch rewind behavior. Only local catalog dataset outputs are supported.

The router test commits two snapshots, rewinds to the first, then resets the output. It checks both the catalog file view and the displaced transactions in PostgreSQL.
