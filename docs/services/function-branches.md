# function branches

`server/services/function-branches.ts` serves `/ai-fde/api/branch/branches`, `/ai-fde/api/branch/batch/rebase` and `/ai-fde/api/branch/batch/range/validate` (plus `/function-registry/api/branch/...`).

- `POST /branch/branches` reads open branch records from the branch-service KV store and returns `{ branchRids, isPublishedOnMain, pageToken }`, matching the client's `getBranchesForFunction` loop.
- `POST /branch/batch/rebase` snapshots the current main function versions and specs onto the target open branch in PostgreSQL KV.
- `PUT /branch/batch/range/validate` evaluates semver satisfaction for each `{ functionRid, branchRid, range }` against the branch's rebased function versions (or main versions before a rebase).

Rebase and range-validation shapes are inferred because only `getBranchesForFunction` had a client call site in the bundle corpus.
