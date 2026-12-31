# Marketplace blocks

`BlockService` is implemented under `/marketplace/api/blocks` with PostgreSQL-backed block versions and shape generation.

A create stores an immutable numbered pending version and returns its block, resolved shapes, packaging request, owner and status. Version and block reads expose pending/owned data or the latest committed version. `commit-data`, `abort` and `data-upload-failed` make an atomic terminal transition guarded by a PostgreSQL advisory lock; a second transition conflicts. Ownership is the calling user.

`generate-shapes` and `generate-shapes-without-block` run the existing Marketplace packaging graph over `{resources, roots}` or derive shapes from a supplied block. Both Compass location variants resolve real Compass resources, including their type, name, children and dataset schema; v2 uses a distinct shape id version. The packaging operations run the shared manifest computation, and Compass shape generation computes different structured results from each resource input.

The operation response bodies are inferred because there are no captures. Tests cover all fourteen operations in `server/test/marketplace-blocks.test.ts`, including state transitions, invalid graphs, two distinct shape inputs and concurrent finalization. Creation snapshots the request before persistence. Concurrent creates serialize through the block advisory lock and produce distinct consecutive versions; aborted newer versions do not hide the latest committed version. The operation tracer confirms PostgreSQL activity for all version operations and input-dependent computation for shape generation.

The tests now use `loadServices` and `dispatch`, not direct service calls, and include literal `/blocks/...` operation paths for the coverage scanner. A fresh scratch-database run verified all fourteen operations through the router. The extracted client endpoint is `marketplaceApi`; the historical unhandled rows in `operations.json` are stale, not missing handlers. No parallel block store or migration is needed.
