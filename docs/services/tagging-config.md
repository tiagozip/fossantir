# tagging configuration

The TaggingConfigAppConfigService contract is present in the frontend bundles; no matching API response capture exists. The ai-fde mount reuses the GFIS app-config revision store and its scope, locator, history, permission and optimistic-version shapes.

All fourteen listed operations are implemented: metadata/full-document listing, latest/versioned reads, history paging, scoped loads, writes, marketplace import, reset, schema/scope reads and validation. GET document routes use the local organization scope. Import accepts documentId, scope and content/payload; reset appends an empty revision rather than erasing history. Validation requires object content and reports errors; schema properties are inferred from stored organization documents, not an authoritative tagging domain schema.

Writes await the existing postgres kv writer. Reads use persisted revision snapshots. `server/test/tagging-config.test.ts` verifies revision round trips, paging, validation, imports, schema and reset. All fourteen operations show postgres state or input-dependent compute in the operation tracer. The test now uses router dispatch and literal Conjure paths so the coverage scanner recognizes every operation, and checks that stale optimistic writes return 409 without changing the latest revision. It runs in the shared isolated test database setup.
