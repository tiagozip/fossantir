# Session log queries

`/foundry-telemetry-service/api/containers/{containerRid}/sessions/{sessionId}/logs` queries the Postgres-backed log receiver, honoring the current user's log visibility. GET and POST read variants filter by timestamp and Conjure field filters, support chronological paging and return `{logEntries,nextPageToken}`. Metadata and throttle status derive from the session's ingested entries. Blob IDs refer to the receiver's persisted entry IDs; blob download, legacy download and v2 download stream only the selected records as octet streams. An unknown blob returns 404.

`server/test/logs-query.test.ts` ingests session records through `/log-receiver/api/logs`, verifies the time and field filters, paging, metadata, throttle changes, and all download formats. No matching captured API body exists; response metadata and blob identity are local compatible choices.

Field filters accept dotted paths such as `tags.executorId`, resolved against the service log payload, the entry and its params. The test also checks that another session's entries stay out of a session's reads, time windows include their lower bound and exclude their upper bound, nested negated filters select no matching rows, and invalid page sizes or offsets return 400. All ten operations have successful shared-log-memory traces.
