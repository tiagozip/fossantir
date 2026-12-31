# Ingress configuration

`IngressConfigurationService` is served under `/control-panel/api/ingress`. Enrollment migration transitions, support access, proxy-protocol migration, and ingress patches persist in the Postgres key/value store.

Patch creation retains the submitted configuration and assigns a RID. Pending and applied queries filter the same stored records by enrollment and domain; patch update can apply a patch. Enrollment availability and networking information derive from the enrollment store, while allowable countries use the most recent applied patch's `allowedCountries` when present and otherwise vary with whether the requested domain is registered.

The client contract provides no captured success bodies for these operations. Responses therefore expose direct state with conventional `status`, `enrollmentRid`, and patch fields while accepting both an array and `{ patchRids }` for batch RID requests.

`PUT /ingress/patch/{patchRid}` accepts the client's `{ patch }` envelope as well as a flat body, merges it into the stored configuration and stamps `appliedAt` when the status becomes `APPLIED`. Applied patches are returned in application order, and the latest one decides the allowable countries of its domain. Non-object bodies are rejected with 400, unknown patches with 404.
