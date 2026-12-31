# Library builder workstate

`/ai-fde/api/library-workstate/{libraryRid}/{sandboxId}` stores the client's `workState` (including `sandboxVersion` and `logic`) in postgres. POST returns `workState` and a generated `stateVersion`; an optional `previousStateVersion` enforces optimistic concurrency. GET returns the last saved state and DELETE clears it. Missing state returns the client-known `LibraryBuilder:WorkStateNotFound` error. No captured response body was available.
