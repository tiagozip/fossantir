# stemma pull request

service key `stemmaPullRequestApi`, prefix `/stemma-pull-request/api`, file `server/services/stemma-pull-request.ts`.

the contract comes from the generated conjure client in bundle `29a2bdfc7b5ad317fe0be49f14cf467dcf116981664829e36775572bed5be776.js` (service `PullRequestService`). screen details come from the graphql `stemmaPullRequest` query in the same client family, which reads `baseBranchName`, `base.repository.rid`, `status`, `latestVersion.reviews` and `mergeInfo.checks`.

## covered

- `GET /pulls` takes the optional query params `baseRepositoryRid`, `baseBranchName` and `status`, and returns a plain array of pull requests. the other client params (`baseBranchNames`, `headCommitishes`, `authors`, `headRepositoryRid`, `headCommitish`, `search`, `sort`, `pageSize`, `pageOffset`) are accepted and ignored.
- `GET /pulls/{pullRequestRid}` returns one pull request, or a 404 conjure error body when unknown.
- `POST /pulls` creates a new pull request and persists it to the database.
- `PUT /pulls` (get or create) returns `{pullRequest, wasPullRequestCreated}` for an existing or new PR.
- `POST /pulls/v2` filters persisted pull requests by status, base/head repository, base branch, head commitish, and title search. Query parameters `pageSize` and `pageOffset` paginate in descending update order, with a stable rid tie-breaker and a next offset token. The request body also accepts these paging fields. The operations test covers matching, nonmatching, and offset queries alongside all eleven legacy record/review/merge batch operations.
- `PUT /pulls/{pullRequestRid}/update` updates the title, description, status, reviewers, group reviewers, `mergeWhenReady` and `deleteAfterMerge`. The status of a merged PR cannot change (409).
- `PUT /pulls/{pullRequestRid}/review` and `PUT /pulls/review/batch` persist per-user overall and per-file reviews. The approval and v2 approval reads derive from these reviews, and the eligible-merger batch checks reviewer write permission.
- `GET /pulls/{pullRequestRid}/record` and `/record/all` return immutable snapshots created on creation, review, update, retrigger, and merge; `versionId` selects an older record.
- `POST /pulls/{pullRequestRid}/merge`, `POST /pulls/v2/{pullRequestRid}/merge`, and `POST /pulls/v2/merge/batch` run the code repository three-way merge, persist merge records, and reject conflicts or unmet requirements.
- `GET /pulls/{pullRequestRid}/merge/info` computes repository conflicts, review status, and required check names.
- `GET /pulls/{pullRequestRid}/approval` evaluates the branch policy stored by `PolicyService` when its type is `v1`. the client reads `result`, a `{rule, satisfied}` wrapper, and `groupToContainingUsers`. `server/lib/approval-rule.ts` keeps the policy's own rule tree and sets `satisfied` on every node of `and`, `or`, `user`, `group`, `notAuthor`, `alwaysTrue` and `alwaysFalse`, and any other rule type is not satisfied. inside an `and` that contains `notAuthor`, the author's own approval does not count. `groupToContainingUsers` lists, per group in the policy, the reviewers who belong to it, and leaves members who have not reviewed out. without a v1 policy `result` is null, which the client treats as no requirement. `status` and `approvals` are extra fields the client does not read. a merge is refused with a 409 `Default:Conflict` while the policy is not satisfied, and `merge/info` then reports `mergeable: false`, `mergeableStatus: "NOT_APPROVED"` and `approvalsStatus: "PENDING"`. the client has no error name of its own for this and reads the merge info. a policy stored for `main` also covers a pull request whose base is `refs/heads/main`.
- `POST /pulls/{pullRequestRid}/retrigger-checks` starts a real Jemma Checks build for the PR head.
- `POST /pulls/batch`, `POST /pulls/branch/pull-requests/batch`, `PUT /pulls/update/batch`, and `PUT /pulls/v2/approved-by-eligible-merger/batch` read or update the same Postgres PR state.

All eleven listed PullRequestService operations pass `server/test/stemma-pull-request-ops.test.ts` on a fresh database. The r15 operation tracer records a successful Postgres-backed call for each: the test creates commits, reviews and updates a request, retriggers a Jemma build, and merges two branches before checking persisted state and file contents. It also checks rejected and approved eligibility, immutable pre-merge snapshots, and branch queries scoped to the repository.


## inferred pull request shape

`{ rid, baseRepositoryRid, baseBranchName, headRepositoryRid, headCommitish, title, description, status, createdBy, createdAt, updatedAt }`, with `status` one of `OPEN`, `MERGED`, `CLOSED`. the graphql fragments confirm `baseBranchName` and the repository rid, the rest is a guess until a screen reads the REST body.



## comments (PullRequestCommentService)

table `stemma_pull_request_comments` (migration `103_stemma_comments.sql`) holds file and global comments, keyed by `ri.stemma.main.comment.<uuid>`.

- `POST /pulls/{rid}/comments/{file|global}` stores the request body (`content`, `references`, and for file comments `location` and `pullRequestVersionId`) and 404s for an unknown pull request.
- `GET /pulls/{rid}/comments/{file|global}` lists them, file comments filter on the `path` query param. Unknown parent pull requests return a Conjure 404 for every comment read or transform instead of looking like an empty comment thread.
- `GET /pulls/{rid}/comments/file/transformed` and `POST /pulls/{rid}/comments/transformedLocations` map each comment line to the requested `pullRequestVersionId` by looking at the stored commit files in `server/lib/code-repo.ts`: the line moves to the nearest identical line in the new version, or the location is null when it is gone.
- `PUT /pulls/comments/{file|global}/{commentRid}` replaces content, `DELETE /pulls/comments/{commentRid}` removes the row.

`server/test/stemma-comments.test.ts` exercises all nine comment operations, including commit-backed line movement, filtered location transforms, update response contents, and deletion checked directly in Postgres without removing the global comment. The r15 trace confirms successful Postgres-backed calls for all nine operations. A second existing pull request cannot read or transform the first request's comments, even when given its comment IDs. The unresolved inventory labels do not reflect the existing handlers; no replacement service is needed.
