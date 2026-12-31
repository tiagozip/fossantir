# SeriesCatalogService

All 21 `/time-series-catalog/api/catalog/series` operations use the PostgreSQL catalog for series, locator and derived-definition persistence. The [catalog contract](../data/time-series-catalog.md#seriescatalogservice) describes the inferred body shapes. The lifecycle tests cover filtered deletion without disturbing other locators, batch lookup of stored derived definitions and direct PostgreSQL readback. `read-series-permission` currently reflects catalog existence, not per-user access grants.

Locator filters compare each requested field by JSON value, including nested objects and arrays. Filtered deletion uses the same comparison as lookup.

The lifecycle test dispatches HTTP requests through the real router, including access checks and response filtering, rather than invoking the service directly. Verification exercises all 21 operations successfully with `pg` trace evidence. Batch locator rejection is also checked directly against PostgreSQL: encountering a missing series must not persist earlier entries in that batch. Deleting a series removes its locator records. Upserts retain the original creation metadata; batch derived lookup omits missing IDs. The operation extractor maps this service to `timeSeriesCatalogApi`; regenerate the inventory to pick up that mapping.
