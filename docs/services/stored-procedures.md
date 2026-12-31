# StoredProcedureService

All 13 assigned camel-case operations are implemented at `/ai-fde/api` by `server/services/stored-procedures.ts`:

- `POST /storedProcedures`, `GET` and `DELETE /storedProcedures/{storedProcedureRid}`
- `POST /bulk/storedProcedures` and `/storedProcedures/{storedProcedureSecurityRid}`
- `POST /storedProcedures/{storedProcedureRid}/specs`, `GET /storedProcedures/{storedProcedureRid}/specs/{specUuid}`
- `POST /storedProcedures/{storedProcedureRid}/specs/page` and `/storedProcedures/bulk/specs`
- `POST /storedProcedures/{storedProcedureRid}/specs/{specUuid}/functions/publish` and `/functions/update`
- `POST /storedProcedures/withFunction` and `/storedProcedures/{storedProcedureRid}/specs/withFunction`

## Contract and storage

Bundle `8f9fa7dc…js` contains the service bridge and SQL Studio publish caller. The caller supplies `{storedProcedureParams: {securityRid, version, query}, functionParams: {apiName, displayName, ontologyBindings}}` for creation and `{storedProcedureParams: {version, query}, functionParams: {functionVersion, ontologyBindings}}` for subsequent publication. Worksheet versions are opaque strings, not function semvers. SQL can be a string or a query object with a `query` string. This bundle actually constructs its client with `objectSetServiceApi`; the assigned operation inventory attributes these paths to `aiFdeApi`. This implementation covers the assigned base; it does not change endpoint resolution.

No REST response capture exists locally for this service. Response envelopes are inferred from the existing Furnace stored-procedure service: `{storedProcedure}`, `{storedProcedures: [...]}`, flat spec records, `{specs: [...]}` for bulk and `{specs: {values, nextPageToken}}` for pagination. Publication returns `{functionRid, functionVersion, storedProcedureRid, specUuid}`.

The routes reuse Furnace's `stored_procedures` and `stored_procedure_specs` tables, access checks, immutable version registration, bulk filters, spec pagination, and cascading deletion. No second store or migration is needed. Optional names default to the security RID or function display name. Function IDs supplied in spec input are discarded; publication owns those fields.

Publishing registers the stored SQL with the existing function registry and executor, then records its function RID, semantic version and publish parameters on the spec. Update adds an executable version to the same function. Combined operations roll back new procedure/spec rows when validation or publication fails. Publishing a second initial function conflicts. Ontology bindings are retained as publication metadata; this does not implement ontology binding resolution, branch isolation, or SQL parameter substitution.

## Verification

`server/test/stored-procedures.test.ts` exercises all 13 operations through the router. Assertions cover read-after-write, immutable versions, pagination, bulk filtering, spec/procedure scoping, rollback, function linkage, exact SQL results across four function versions, and deletion cascading. Traced successful calls for every listed path have PostgreSQL state evidence. Function execution uses the existing SQL engine.
