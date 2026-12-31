# deletion coordinator

prefix: `/deletion-coordinator/api`, keyed by `deletionCoordinatorApi`.

all ten `DeletionContextService` contracts appear in `bundles/frontend/0835801566136bdc2e49e90f5586cbd01b8470afa710363d3089642c3dbf9817.js`, and the full `@foundry/deletion-queue` Control Panel consumer lives in `bundles/frontend/3e6c8d4e6ed225edc40347f261a281de5663fc0f85df987b65cc290dda949eb3.js`.

| method | path | local behavior |
| --- | --- | --- |
| POST | `/deletion-contexts` | validate the target seed (`project`, `compassNamespace`, `organization`, or `enrollment`) and retain a `WAITING_FOR_APPROVAL` request |
| GET | `/deletion-contexts` | page requests with repeated `status`, `type`, `pageSize`, and `nextPageToken` filters; return `{contexts, values, nextPageToken}` |
| PUT | `/deletion-contexts/preview` | calculate `{seed, resources, namespaces, organizations}` from the selected project's or namespace's current resource subtree without writing |
| GET | `/deletion-contexts/feature-flags` | read the user's workspace feature flag and return `{deletionContextView: boolean}` (defaults to true) |
| GET | `/deletion-contexts/{rid}` | return the stored request or Conjure-style 404 |
| POST | `/deletion-contexts/{rid}/start` | remove the seed project and its descendants from the shared store, record `approved`, `started`, and `completed` transitions, mark `COMPLETE`, and return `{time, user}` |
| POST | `/deletion-contexts/{rid}/reject` | record a `rejected` transition with `{time, user, reason}`, mark `REJECTED`, and return `{time, user, reason}` |
| GET | `/deletion-contexts/{rid}/namespaces` | return `["ri.compass.main.folder.home"]` when the home namespace exists |
| GET | `/deletion-contexts/{rid}/organizations/{organizationRid}` | return `{rid, name, hosts, namespaceRids, numUsers}` with current principal count and seed namespace for the shared organization or 404 |
| GET | `/deletion-contexts/{rid}/enrollments/{enrollmentRid}` | return `{rid, enrollmentRid, organizationRids, organizations, namespaceRids}` for the shared enrollment or 404 |

deletion contexts use Conjure `DeletionStatus` enum strings (`INITIALIZING`, `WAITING_FOR_APPROVAL`, `NOT_STARTED`, `IN_PROGRESS`, `ITERATION_COMPLETE`, `COMPLETE`, `REJECTED`, `REJECTED_REVERTING`) and `DeletionTransition` union objects (`approved`, `started`, `iterationCompleted`, `completed`, `rejected`). missing projects, contexts, organizations, and enrollments return `NOT_FOUND` with `DeletionContextService:<Thing>NotFound`. invalid inputs return 400 and repeated approval or rejection returns 409.


contexts linked to an approvals task (see [approvals.md](approvals.md#deletion-queue-links)) carry `useApprovalsService: true` and `approvalsTaskRid`, and every `/deletion-contexts/{rid}` route also accepts the linked task rid.

deletion contexts are stored in the postgres kv table under namespace `deletion-coordinator`, key `contexts`, and are reloaded on start, so a restart keeps them and the approvals task links rebuilt from `approvalsTaskRid`. `server/test/deletion-coordinator.test.ts` checks the stored copy after a reject.

Once the seed resource is gone, only the creator of the context and administrators can read it. A preview lists only resources the caller can read, and `/start` answers 403 when a non-administrator cannot write every resource under the seed.
