# Authoring branch service

`/branching` under `/code/api` and the `/ai-fde/api` compatibility base reads code repository refs, commits and tags from `server/lib/code-repo.ts`, plus `stemma_pull_requests` from PostgreSQL.

- `check-global-branchable` returns true only when every requested repository resolves to a branch head.
- `check-deployable` checks that the pull request is open, both refs resolve, and the base commit is an ancestor of the head.
- The pull-request lookups return open pull-request rids for the branch name or `refs/heads/<branch>`.
- `version-target` advances the patch component of the highest semver tag reachable from the branch. Without one, it returns `0.1.0`.
- `functions-rebase` three-way merges `functions/` files from the merge base, target and branch, then stores the rebased function snapshot. It reports conflicts and does not move repository refs.
- `add-to-branch` and the matching DELETE update the canonical branch-service resource membership and persist it in PostgreSQL. Global branch rids map to repository refs instead.
- `create-tag` validates its name and commit, rejects duplicates, and persists the tag in `code_refs`.
