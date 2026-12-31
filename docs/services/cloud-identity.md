# CloudIdentityService

`/resource-policy-manager/api/cloud-identity` stores identities in the existing resource-policy-manager persistent map and secrets in the credentials store. `POST /create` accepts `enrollmentRid`, `cloudProvider`, `permissions` and optional `credentials` and returns the generated RID. `GET /{cloudIdentityRid}` loads one identity; `POST /get` and `/credentials` accept arrays under `identityRids`, `cloudIdentityRids` or `rids` and return RID-keyed maps. `POST /update-permissions` takes `identityRid` and `permissions` and persists the change. All five operations require an administrator with access to the backing enrollment. Bulk requests omit identities belonging to inaccessible enrollments, including credential requests.

A missing single identity returns `CloudIdentity:IdentityNotFound`; bulk reads omit absent RIDs and never include credentials in metadata. Malformed bulk requests are rejected rather than silently dropping non-string RIDs. Credential requests read the encrypted PostgreSQL records through the shared credential store, omit unconfigured identities, and carry `Cache-Control: no-store`. This is local storage and lookup, not cloud-provider provisioning or credential issuance.

The request shapes are inferred from the client bundle; no captured cloud-identity API response is available. Permissions and optional credentials must be objects, not arrays; invalid updates leave existing permissions unchanged.

`server/test/cloud-identity.test.ts` exercises all five operations through the router, checks persisted permission updates, omitted missing identities, encrypted credential storage and administrator enforcement. A traced run records `pg` or shared identity/credential memory for all five successful calls.
