# Description service

`POST /compass/api/batch/descriptions` patches existing Compass resources and flushes the existing resource store to Postgres. The client declares `DescriptionService.patchDescriptions` at `/batch/descriptions`; no captured batch body exists. Locally accepted bodies are a RID-keyed map, `{descriptions: map}`, `{patches: map}`, or a list of `{rid, description, longDescription}` patches. Null clears a description; omitted fields remain unchanged. The complete batch is validated and authorized before mutation.

`server/test/descriptions.test.ts` checks persistent writes, clearing, unknown resources and validation without partial mutation. Traced successful calls record `pg` state.

The batch test reads the PostgreSQL row after a clear to verify it removes only the short description and preserves the long description.
