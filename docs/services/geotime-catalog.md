# GeotimeCatalogService

The `/ai-fde/api` dispatcher implements all 16 catalog operations in `server/lib/geotime-catalog.ts` and `server/lib/geotime-catalog-extras.ts`.

- `PUT /integration/rid/preallocate` persists a reservation and returns `rid` and `integrationRid`.
- `POST /integrations/register` and `PUT /v1/integrations/register` persist batches atomically. Entries carry an `integration`, optional preallocated `rid`, and `destination: {namespace, systemId}`. A destination may also be specified on the batch.
- `POST /geotime/live/integrations/update` and its `PUT /v1/...` alias update integrations by destination and composite integration id, returning per-update failures.
- `PUT /v1/delete/integration` deletes by integration rid and distinguishes missing integrations.
- `PUT /integrations/validate`, `/integrations/interface-mappings/validate`, and `/v1/geotime/live/schema/validate` compute validation results from supplied fields. Interface validation consults the existing ontology interface store.
- `PUT /v1/geotime/live/schema/register` stores a validated observation schema per destination namespace.
- `PUT /v1/resolve/rids` and `/v2/resolve/rids` resolve stored integration rids into `mapping` entries containing a `geotimeLive` union member; unknown rids appear in `invalid`.
- `PUT /v1/resolve/gtsrs` resolves `{integrationRid, id}` series references, separating unknown references.
- `PUT /namespace/behavior` and `/namespace/behavior/batch` derive schema and integration counts from PostgreSQL.
- `PUT /available-target-destinations` lists existing writable Compass projects, optionally filtered by `namespaceRids`.

State lives in migration `103_geotime_catalog.sql`, using the shared database helpers. Reads filter namespaces by authorization; writes check destination access. Integrations require a name and an id with source system, collection and observation spec ids. Retention days must be finite and nonnegative. Schema validation checks names, duplicate fields, schema id consistency and the field limit.

Contracts were checked against the Conjure literals in `6a662554...js` and the management UI in `84034f6f...js`. The latter directly confirms schema registration, update, deletion, and namespace pagination request shapes. No captured catalog response exists; validation envelopes and less frequently used response shapes are inferred local semantics, not a claim of full remote compatibility. This catalog stores metadata, not time-series observations or remote peering.

`server/test/geotime-catalog.test.ts` checks write/read/update/delete, resolution, namespace/source filters, pagination, validation, destinations and ontology mapping. All 27 operations across the catalog family return 2xx in the traced test; 24 touch PostgreSQL and three validators show input-dependent compute.
