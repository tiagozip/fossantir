# source service encoding

`SourceService.encode` uses `PUT /tiles2/api/source/encode`. Its bundle contains the operation but no call site or captured body; the local request is either a source-id string or `{sourceId}`, and the response is an encoded id string.

The operation validates the source against the existing tiles2 registry, then encodes its id as `s1.<base64url>`. Existing source-config, style and tile routes resolve these ids back to the configured source, including its upstream proxy. Unknown sources return `SourceService:SourceNotFound` rather than producing unusable ids. No parallel source store is created.

Verified by encode then config-read round trips for distinct configured sources in `server/test/tiles2.test.ts`, including invalid and missing ids. Distinct-source encode calls also run through the dispatcher. The traced encode has `compute: true`; the extractor pins `SourceService` to `tiles2Api`. Slippy metadata lookup with the encoded ID also returns the configured source's zoom limit. The string and object forms produce the same stable id for the same configured source. The token is not an authorization credential.
