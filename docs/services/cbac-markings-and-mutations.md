# CBAC configuration, markings and mutations

Served under `/multipass/api/cbac/*` on top of the shared multipass marking catalog and Compass resource store.

- `GET /cbac/config/ui`: returns public marking-category descriptions as `config.selector.notices`.
- `GET /cbac/markings/resources/{resourceId}` and `GET /cbac/markings/users/markings`: return active marking IDs inherited by the resource or held by the current user.
- `GET /cbac/edit/{category,marking}DisplayInformation{,ForUser}`: list active categories or markings, optionally narrowed to the caller's grants.
- `POST /cbac/edit/{canonicalise,condense,combine}`: filter unknown IDs and return a canonical sorted set.
- `POST /cbac/edit/restrictions`: reports unknown marking IDs in `disallowedMarkings` and an empty `impliedMarkings` list.
- `POST /cbac/edit/parse`: parses `classificationStrings` by display name into `result` and `errors`.
- `POST /cbac/edit/setClassification/{resourceId}`: persists updated markings on a Compass resource (admin-only).

`server/test/cbac-marking.test.ts` verifies reads and grant revocation. `server/test/cbac-mutation.test.ts` checks each of the ten mutation paths, catalog-driven display information, deduplication/sorting, parsing errors, invalid-resource/unknown-marking errors, and a PostgreSQL classification round trip. All twelve paths produced 2xx test traces with `state: ["pg"]`; the operations inventory's unhandled status predates these handlers. No CBAC API response capture is available locally.
