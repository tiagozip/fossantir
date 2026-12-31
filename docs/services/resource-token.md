# resource token

`POST /multipass/api/tokens/resource/{resource}` returns `{token}` as consumed by the embedded notepad security-context client. The service validates a governed resource and the caller's read permission, then uses the existing multipass token issuer and `api_tokens` table to issue an independently revocable five-minute bearer credential for that caller. Unknown resources return 404.

The resource is recorded in the client ID as `resource:<rid>`. `authenticate` in `server/lib/auth.ts` limits such a token to GET requests for that resource's notepad document, metadata, permissions and versions; any other request is refused as outside the token's scope. Caller permissions still apply on top.

`server/test/resource-token.test.ts` asserts PostgreSQL persistence, credential hashes, caller identity, expiration, independent issuance, authentication for the resource and rejection of other paths and writes, and missing-resource rejection. The client contract is present in the bundles; there is no captured response. The r15 targeted traced run returned 200 with postgres state; the test also checks that the credential has not already expired.
