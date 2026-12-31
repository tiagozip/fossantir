# approvals-app

shell `server/shells/approvals-app.html`. the inbox lives at `/workspace/approvals-app` and the details page at `/workspace/approvals-app/task/{taskRid}`. the backend is [../services/approvals.md](../services/approvals.md).

## screens

- inbox: quick filters for your inbox, created by you and all requests, each with a live count. also request type, status, creator, date and project filters, a free text search that starts at 3 characters and is sent as a `title` filter, and a sort by recently or oldest created. filters persist in local storage. the search text does not.
- details: title, status tag, justification (editable), request details, reviewer tasks, invite reviewers panel, and the buttons Close, Reject, which offers request changes or reject and close, Approve and Apply.

## checked end to end in a browser

- approve, reject and close, reject with a reason, apply, edit justification and add a reviewer all call the graphql mutations, update the page in place and survive a reload.
- the inbox lists tasks, filters and counts match, and the search narrows the list.
- there is no create screen in this app. tasks come from other apps, so use `POST /approvals/api/task-requests/create` to make test data, for example `{ "taskType": "compass:request-access-to-resource", "title": "demo", "request": { "projectRid": "ri.compass.main.folder.proj-demo" } }`.

## client bundle gaps

some lazy chunks of this app are not in the shipped corpus, so the page logs `ChunkLoadError` and some pieces stay blank. these cannot be fixed server side.

- the target project in an access request shows an icon without its name on the details page because of a missing chunk `65452` (`999c84c9356fdcef75a19ce7c5e14d4fdbdec364e4f67f47c5133b8f8d2caaaa.js` is a known unfetchable file).
- the inbox search text is lost on reload. the bundle persists the quick, type, status, creator, date and project filters to local storage but keeps the search query only in component state, and the search is sent to the server as a `title` filter on each request, so the server has nothing to restore it from. this is client behaviour, not a server gap.
- the sidebar logs "Failed to load favorites". that is the shared shell, not this app.
- task detail pages for `ontology-metadata:approvals` throw unless the owning service supplies its own request data. `cdm:publish-request-approval-task` tasks have no type-specific renderer in the client, so they show the generic task header and its deep link `/workspace/cdm-app/publish-requests/{rid}` redirects to `/workspace/approvals-app/task/{rid}`, see `server/lib/legacy-route.ts`.
- the client never shows its own details page for `ontology-metadata:approvals` or `cdm:publish-request-approval-task`. it redirects ontology tasks to `/workspace/ontology/proposals/{taskRid}`, which renders the Ontology Manager proposal overview for tasks that `createBranch` in `ontology-metadata.ts` makes, since their request carries `ontologyBranchRid`. a task of that type created without a branch resolves as a plain `ApprovalRequest`, so the proposal page shows "The proposal cannot be found" instead of throwing on a null branch. checked in headless chromium on 2026-11-26.
- cdm tasks redirect to the `cdm-app` route, which this corpus does not ship, so the client builds `/workspace/approvals-app/undefined/publish-requests/{taskRid}` and lands on the inbox. there is no cdm app or service to back it.
- retention change requests reach `/workspace/approvals-app/task/{taskRid}` and the task payload contains `RetentionPolicyChangeSubRequest`, but the policy diff body does not render in this corpus because its per-subtask viewer is in a lazy chunk missing from `bundles/frontend`. this is a client-bundle gap, not a server handler gap.
