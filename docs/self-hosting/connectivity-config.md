# connectivity config

`connectivityConfigApi` maps to `/connectivity-config/api` in `docs/reference/endpoints.json`.

`GET /connectivity-config/api` returns `{ "values": [], "nextPageToken": null }`. other requests under this prefix return HTTP 404 with `errorCode: "NOT_FOUND"` and `errorName: "ConnectivityConfigService:ResourceNotFound"`.

this is a placeholder with explicit errors, not a verified policy implementation. the local JavaScript corpus uses `connectivityConfigApi` only as an availability gate (`getServiceUrl` null check and a `requiredServices` entry for the control panel enrollment and unified management screens), with no Conjure calls bound to it. searches for `ConnectivityConfig`, `connectivity-config`, network policies, and egress found only request-category labels for inbound connection and network policies. there are no captured responses for this prefix. the root page and error name are local conventions, not recovered client contracts.

no writes are implemented because no write contract was found. this service does not change network access or claim to enforce policies. it needs no shared store records until a resource contract is available.

rechecked against the full bundle corpus from this worktree: `connectivityConfigApi` appears in six JavaScript chunks, only in `null!=getServiceUrl("connectivityConfigApi")` presence checks and required-service lists, which show the certificate upload and enrollment discovery screens when the service is configured. no bundle issues a request to a path under `/connectivity-config/api`. the certificate, server certificate bundle and egress policy data those screens read goes through graphql (`connectivityClientCertificate`, `connectivityServerCertificateBundle`, `egressPolicy`) and `/source-store`, so a real contract here is blocked on the client ever calling it.

`server/test/connectivity-config.test.ts` pins the placeholder contract: the root page returns an empty paged collection, and any deeper path returns the explicit local 404. a browser check of the control panel on port 6237 proved the configured service key is enough for the app shell; the unmodified client never requested `/connectivity-config/api`, so there were no stubs to replace under this prefix.
