# Repository status

`POST /ai-fde/api/status` and `POST /code/api/status` (StatusService.getStatus) take `{repositoryRid, branchWorkState?: {branchRef, defaultRef, workStateRid}}` and resolve the refs against the code repository store in `server/lib/code-repo.ts`. `status` is `READY` when the branch resolves, `BRANCH_NOT_FOUND` when the repository has branches but not that one, and `EMPTY` otherwise. `defaultBranchStatus` compares the branch head with the default branch head, and `remoteBranchStatus` compares the work state's local head with the branch head. An unknown repository gives 404.
