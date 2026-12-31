# StreamingTaskService

Magritte streaming extract creation returns an ID. Fetch and bulk fetch return the stored configuration, including source, dataset, adapter and connector runtime. Updates merge configuration; source indexes follow source reassignment and deletion. SDK migration and rollback persist a local `new`/`legacy` selection. These operations manage task definitions; they do not start a remote streaming connector.

All nine operations are exercised in `server/test/streaming-task-service.test.ts` against the existing PostgreSQL KV store. The lifecycle test checks the persisted record is gone after deletion; the tracer confirms PG writes and shared-memory reads.

The lifecycle test also reads the PostgreSQL record after migration, verifying the updated source, name and SDK selection together before rollback.

a streaming extract belongs to the user who created it and to the owner of its source. other users get `PERMISSION_DENIED`, and the bulk and per-source lookups leave the extract out.
