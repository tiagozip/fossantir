# InstallationJobDraftService

Prefix: `/marketplace/api/installation-job-draft`

Draft state is persisted in Postgres through `kvSet("fossantir", "marketplace-job-drafts", ...)` in `server/services/marketplace-install.ts` and resolved against installed block sets, Marketplace product metadata and Compass resources.

## Operations

- `POST /installation-job-draft`: create and persist a named installation draft; tested through direct Postgres KV read-back of its name and installation reference, then list and metadata reads. The traced call succeeds with `state: ["pg"]`.
- `GET /installation-job-draft/list`: list the live drafts, filtering by `blockSetId` and `installationRid`, with `pageToken` and `limit` pagination. Query names come from the bundled `listJobDraftsForUser` bridge call. Traced tests verify that the listing reflects persisted creation and later edits.

- `PUT /installation-job-draft/{jobRid}` and `PUT /installation-job-draft/{jobRid}/v2`: validate installation references, persist updated draft name and installation entries, and return `{ draft, metadata }`.
- `POST /installation-job-draft/{jobRid}/installations/modify`: apply `add`, `remove` and `edit` (`targetVersionOverride`) installation mutations and persist the updated draft.
- `PUT /installation-job-draft/{jobRid}/settings`: persist `jobSettings` on the draft.
- `GET /installation-job-draft/{jobRid}/metadata` and `GET /installation-job-draft/{jobRid}/metadata/v2`: read stored draft metadata and `jobSettings`.
- `GET /installation-job-draft/{jobRid}/resolved`: resolve `targetInputShapes` against Compass resources and block set input types.
- `GET /installation-job-draft/{jobRid}/shapes`, `POST /installation-job-draft/{jobRid}/shapes/inputs` and `POST /installation-job-draft/{jobRid}/shapes/outputs`: compute input shapes, output shapes, input groups and block dependencies for the draft's target versions, filtered by `installationRid` and requested shape IDs.
- `GET /installation-job-draft/{jobRid}/validations`, `GET /installation-job-draft/{jobRid}/status` and `GET /installation-job-draft/{jobRid}/input-statistics`: compute missing inputs, version/installation errors and input counts from the draft's resolved state.
- `POST /installation-job-draft/{jobRid}/refresh`: recompute resolved inputs and validations and update `lastModified` in Postgres.

The draft editor in bundle `22952` reads `status.type` as `idle` before a submit, `{ statistics: { mandatory, optional, linked } }` for input statistics, and `targetLocation`, `resolvedInputShapesAndProvenance`, `appliedRecommendations` and `ownerValidationErrors` on drafts. The submitted job keeps the draft rid, because the editor opens the job page with it. We have no optional or linked inputs, so those counts are zero. `server/test/audit-marketplace-draft-contract.test.ts` asserts these.
