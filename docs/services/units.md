# UnitsService

All eight `/codex-hub/api/v1/units` operations read the shared PostgreSQL KV registry (`codex-hub/units`). On first use it is initialized from `server/lib/codex-units.ts`; operators can extend it through the existing database helper without changing handlers. Names, aliases, quantities and conversion coefficients are derived from that registry. V1 conversions list compatible targets; V2 returns affine coefficients `(factor, offset)`.

`server/test/units-operations.test.ts` persists a furlong definition and proves every operation observes it. The tracer records PostgreSQL work for all eight operations. The bundle declares scalar named GETs and list-body batch POSTs; there are no captured unit responses.
