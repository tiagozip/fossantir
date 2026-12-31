# logic builder

`POST /eddie/api/logic/get/by-rids` accepts a RID array (the bundle's `getLogicsByRids` calls pass arrays). Existing object requests with `rids` or `logicRids` remain supported. The result is `{logics:{<rid>:metadata}}` for resources in the existing Postgres-backed Eddie logic store. Unknown RIDs are omitted instead of silently creating a new logic.

`server/test/eddie-logic-builder-ops.test.ts` creates a logic, reads back its actual metadata and verifies omission of a missing RID. Operation tracing records shared service-store memory for the lookup.

Sandbox creation forks the main head. Rebase preserves the draft snapshot while recording the requested parent and rejects unknown sandboxes or versions. `server/test/eddie-logic-builder-ops.test.ts` verifies both operations through the Eddie endpoint.
