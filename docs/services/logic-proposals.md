# Logic proposals

The six proposal operations under `/ai-fde/api/logic/{logicRid}/proposals` use Eddie's Postgres-backed logic store. Listing filters by open or closed status and source sandbox and paginates by creation time. Global branch lookup resolves an open proposal through its source sandbox. Reviews and closes enforce an optional proposal version, append durable events, and advance the version. Reset creates a distinct open proposal and sandbox based on the source's prior version rather than echoing the original.

`server/test/logic-proposals-ops.test.ts` creates a logic and branch, then verifies filtering, global branch lookup, review event persistence, reset, and close state transitions through the `aiFdeApi` service.
