# issues (`issuesApi`, prefix `/issues/api`)

implemented in `server/services/issues.ts`. the client calls the conjure `IssueService` for a few things only (issue links and notification badges use `getIssueFullSummary`). the issues app, the report issue dialog and the open issues popover go through the graphql gateway, covered by `server/services/issues-gateway.ts` (see the graphql section below).

`IssueSearchServiceV2` is also under this prefix at `/issues/api/search/issues/v2`. Monocle uses it for issue-count badges on resources.

## endpoints

| method | path | notes |
| --- | --- | --- |
| POST | `/issues` | create, returns `{ rid, issue }` |
| GET | `/issues/{issueRid}` | returns the issue or 404 |
| GET | `/issues/{issueRid}/full-summary` | returns `{ issue, records, resolvedReferences, associatedOrganizations, cbacMarkings, assignees, linkedResource }`. 404 with a conjure style error when missing |
| GET | `/issues/{issueRid}/records?startRecordId=` | returns `{ records, resolvedReferences }` |
| PUT | `/issues/{issueRid}` | partial update (`status`, `severity`, `title`, `archived`, `dueDate`, `addAssignees`, `removeAssignees`, `associatedOrganizations`), returns the updated issue and `{ records, resolvedReferences }` |
| DELETE | `/issues/{issueRid}` | deletes issue and its records; 404 for missing issue |
| POST | `/batch/issues` | body is a list of rids or `{ issueRids }`, returns `{ issues }` along with a rid-to-issue map |
| PUT | `/batch/issues` | body `{ issueRids, update }` or `{ updates: { rid: patch } }`, returns `{ updatedRecords }` |
| DELETE | `/batch/issues` | body is a list of rids or `{ issueRids }` |
| POST | `/batch/resources/issues` | body is a list of rids or `{ resourceRids }`, returns a map resource rid to open issues linked to it |
| POST | `/create-aip-feedback-report` | creates a retrievable issue with an `AIP_FEEDBACK` record containing the complete input, returns `{ rid }` |
| POST | `/search/issues/v2/search`, `/search/issues/v2/search-v2` | returns matching issue rids, issue objects, total count and aggregation counts |
| POST | `/search/issues/v2/batch`, `/search/issues/v2/batch-v2` | runs the same search shape for each request and returns `{ responses }` |
| GET/POST | `/tags` | list (`{ values, nextPageToken }`) and create tags (`IssueTagService`). create returns `{ tag }`, `supporter` is a principal or null, `scopeId` is `{ organizationRid, type }` or null |
| PUT/DELETE | `/tags/{tagRid}` | update (returns `{ tag }`) or archive a tag, 404 as `Default:NotFound` when missing |
| GET | `/issues/{issueRid}/tags/records` | `{ records, resolvedReferences }`, the `TAGS_CHANGED` records for the issue with `data: { type: "associated", associated: { addedTags, removedTags } }` |
| GET/POST | `/batch/resource/tags` | reads/writes tag associations for one or more resource rids, mutates `issue.tagRids` and records `TAGS_CHANGED` |
| POST | `/settings/access` | returns `allowedGlobalIssueSettings` keyed by `RULE`/`SUPPORT_CONFIG`/`TAG`/`TEMPLATE` and requested organization scope settings resolved against known organizations; `checkGlobalSettings: false` suppresses globals (`IssueSettingsService`) |
| GET | `/comments/issues/{issueRid}/visibility` | `["ALL"]` for local issues, also `PALANTIR_SUPPORT` when the stored issue has a support type; 404 for missing issues (`IssuesCommentsService.getAllowedCommentVisibilities`) |
| GET | `/comments/{issueRid}/comments` | `{ comments, resolvedReferences }` |
| PUT | `/comments/issues/{issueRid}/comment` | create a comment, returns `{ comment }`, also writes a `COMMENT` issue record so `IssueEventsQuery` sees it |
| PUT | `/comments/issues/{issueRid}/comment/{commentId}` | edit a comment's content, returns `{ comment }`, 404 as `Default:NotFound` style error when missing |
| POST | `/comments/comments/page`, `/comments/comments/page-v2` | paginated comment list with `sortOrder` (`NEWEST_TO_OLDEST`/`OLDEST_TO_NEWEST`), returns `{ comments, nextPageToken, totalCommentCount, resolvedReferences }` |
| POST | `/comments/comments/batch` | `{ requests: [{ issueRid }] }` -> `{ responses: [{ request, response }] }` |
| POST | `/comments/comments/counts` | `{ resources: [{ rid }] }` -> `{ responses: { [rid]: { totalCount } } }` |

## operation verification

`server/test/issue-service.test.ts` covers creation, resource-specific open issue lookup, record cursors, both deletion operations and feedback reports through router dispatch. Deleting an issue removes its records; fetching missing issue records returns 404. Feedback reports preserve the full request in the existing records store, use provided title/description when available and serialize the input as the description otherwise. The feedback request has no captured body or call-site field contract in the corpus, so this local representation is inferred rather than a remote support ticket integration.

## shapes inferred

the Conjure `IssueService` and `Issue` shapes are consumed in bundle `49023d3d...js` (`hE` service factory, `Lu`/`jN` selectors, `XD` table row, `erN` detail view, `Qs` edit form) and `9a3f1721...js`. issue search accepts the filters Monocle sends for target rid, status and labels. aggregation values are counts over the matched issue list.

issue: `rid`, `title`, `description`, `severity` (`LOW_PRIORITY`, `MEDIUM_PRIORITY`, `HIGH_PRIORITY`, `BLOCKING`, plus legacy `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`), `status` (`OPEN`, `ACKNOWLEDGED`, `AWAITING_VERIFY`, `AWAITING_FIX`, `CUSTOMER_ACTION_REQUIRED`, `SUPPORT_ACTION_REQUIRED`, `ON_ROADMAP`, `PENDING_CLOSURE`, `CLOSED`, `AWAITING_TRIAGE`, plus internal `IN_PROGRESS`, `RESOLVED`), `archived`, `assignees` (`{ type: "user", user } | { type: "group", group }`), `assigneeIds`, `reporterId`, `attribution` and `lastUpdateAttribution` as `{ time, userId }`, `latestRecordId`, `metadata` (`data`, `resource`, `objectData`, `dataRequest` or `question` union), `context` (`{ checkRid }`), `associatedProducts`, `filingReasons`, `followerUserIds`, `externalTicketId`, `priority`, `supportType`, `linkedResourceRid`, `tagRids`, `cbacMarkings`, `associatedOrganizationRids`, `created` and `updated` as `{ time, user }`, `dueDate`.

seed data is two open issues linked to the `flights` and `airports` datasets, assigned to `store.me`. state lives in the Postgres `kv` store and survives restarts. status, severity, title, assignee, due-date and archive changes write typed issue records (`statusChanged`, `severityChanged`, `titleChanged`, `assigneesChanged`, `dueDateChanged`, `archivedChanged`).

## graphql gateway

`server/services/issues-gateway.ts` maps the in-memory issues to the gateway types and is wired into `server/services/graphql-gateway.ts` (`issuesResolvers`, the `ResourceMetadata.openIssues` child resolver, `Organization.supportTypes`, `Enrollment.permissions`, `globalPermissions.canCreateIssue`).

| operation | what it reads |
| --- | --- |
| `IssueBadgeData`, `IssueBadgePopoverData` | `resourceMetadata.openIssues(pageSize, pageToken)`: open (OPEN, IN_PROGRESS) issues linked to the resource, newest first, with `totalNumberOfResults` |
| `IssueQuery`, `IssueBodyQuery`, `EditIssueDialogQuery`, `IssueListActionsIssueQuery` | `issue(rid)`: title, description, status, severity, assignees, linked resource, permissions for the user, support type. null when the rid is unknown |
| `IssueEventsQuery` | `issue.events`: the `COMMENT` records of the issue |
| `CreateIssueDialogQuery`, `CreateIssueMutation`, `CreateIssueViewMutation` | `me.organization.supportTypes`, `enrollment.permissions`, then `createIssue(...)` calls `openIssue` and returns the issue |
| `CanCreateIssueQuery` | `globalPermissions.canCreateIssue` (true) |
| `EnableGlobalLabelsQuery` | `issuesQuotas.enableGlobalLabels` (false) |

inferred enums (the bundles only expose the client side use): severity on the wire is `HIGH_PRIORITY`, `MEDIUM_PRIORITY`, `LOW_PRIORITY` (the REST `CRITICAL` also maps to `HIGH_PRIORITY`). status is `OPEN`, `ACKNOWLEDGED` (our `IN_PROGRESS`) or `CLOSED` (our `RESOLVED` and `CLOSED`). issue visibility is `CONTRIBUTORS`. there is one support type, `ri.issues.main.support-type.general`, with no initial assignee, no allowlist and no support teams.

the assignee on an `Issue` resolves through the same `organization()` helper used everywhere else in the gateway, so it now carries a real `rid`/`name` instead of nulls. the create-issue dialog filters its organization picker on that field (`ej()` in the bundle); with nulls the filter always returned empty and Submit stayed disabled forever. fixed in `server/services/graphql-gateway.ts`, verified end to end: open the dialog from the Support menu's "Contact support" item, fill it in, submit, and the new issue shows up in the issues app list.

verified in the browser: the issue badge on a dataset header (`/workspace/dataset/preview/ri.foundry.main.dataset.flights/master`) shows the open count and its popover lists the issue titles; `/workspace/issues-app` renders the list shell with live counts and search; the create-issue dialog opens, resolves a real organization, and submits; an issue's comment thread loads, accepts a new comment through the UI, and the comment is visible immediately. covered by tests in `server/test/issues-gateway.test.ts` and `server/test/issues.test.ts`.

## comments

`IssuesCommentsService` (prefix `/issues/api/comments/...`, see the table above) shares its backing store with the generic `CommentService` (`server/services/comments.ts`, prefix `/comments/api`), keyed by `issueRid` as the generic `resourceId`. this matters because the issues-app UI's comment delete action calls the generic service directly (`commentsApi` fetch client, module `294607`) as `DELETE /comments/api/{resourceId}/comments/{commentId}`, not a dedicated issues-app path. `server/services/comments.ts` exports its internal helpers (`listOf`, `saveList`, `actorId`, `referencesIn`, `publish`, `commentResponse`, `notFound`, `invalidArgument`, `type Comment`) and `issues.ts` reuses them, so a comment created through `IssuesCommentsService` is visible and deletable through `CommentService` and vice versa, with no separate comment store to go stale. comment visibility is `ALL` or `PALANTIR_SUPPORT` (client also sends `UNKNOWN_VISIBILITY`, treated as `ALL`). creating or editing a comment also writes a `COMMENT` issue record, which is what `IssueEventsQuery`'s `issue.events` (already implemented in `issues-gateway.ts`) reads.

## known client-only gaps

`/workspace/issues-app`'s entry chunks (`7c0be2aabd317ab8add935d6a1b39d645580f71519ec1f96cf0826c4f9393f10.js`, `329984953a877b961247fc865cb4695e1655db90a1991b976d52b07551ebf070.js`, `49c6993de949043b050e1e451e92a909217198a11580f35db2eebc65b97a2a60.js`) are confirmed absent from the shipped bundle corpus (`docs/reference/unfetchable-chunks.json`); the browser throws `ChunkLoadError`/`ERR_ABORTED` for them no matter what the server returns, so the app shell can only be proven through the APIs it calls, not a full render. those APIs (`IssueQuery`, `IssueBodyQuery`, `IssueEventsQuery`, `EditIssueDialogQuery`, search, tags, settings, comments) are implemented and covered by tests. there is no distinct "Report issue" dialog in the client beyond the Support menu's "Contact support" item (which opens `CreateIssueDialogQuery`/`CreateIssueMutation`); no missing chunks were found for it, and it is now fully working end to end. the client ships no GraphQL mutation for editing an existing issue (`persisted-queries.json` only has `CreateIssueMutation`/`CreateIssueViewMutation`); edits go exclusively through the Conjure `PUT /issues/api/issues/{issueRid}` path, which is implemented.
