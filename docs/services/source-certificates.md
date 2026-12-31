# source certificates

`SourceCertificateService` is called through `magritteCoordinatorApi`, so the routes are `/magritte-coordinator/api/source-certificates/source/{sourceId}/...`, handled by `server/services/source-certificates.ts`.

- `PUT .../server/{alias}`: a `{type: "pem", pem}` trust certificate.
- `PUT .../client/{alias}`: `{privateKey, certificates[]}` for a client identity. A malformed private key is rejected before replacing an existing identity.
- `DELETE` on either removes the alias. the stored bundle is removed when both maps are empty.
- `GET .../source/{sourceId}`: the full bundle, `{server, client}`.
- `GET .../redacted`: the same, with each client identity reduced to its certificate list so private keys never leave the server.

Full reads and all writes require an administrator; redacted reads remain available to source users. bundles are encrypted at rest in the credential store, scope `source-certificates`.

`server/test/source-certificates.test.ts` verifies all six methods through the dispatcher, including reload from postgres, independent server aliases, alias replacement, source isolation, and private-key redaction. Reads now decrypt the persisted credential row instead of relying on a process-local cache, so a second process's replacement is immediately visible. A test replaces the encrypted row directly and verifies both full and redacted reads without reloading credentials. The extractor pins the service to `magritteCoordinatorApi`. All six operations trace to PostgreSQL. Redacted reads retain server trust entries alongside the client's public chain.
