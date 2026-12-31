# recipes

`/recipes/api`, endpoint key `recipesApi`. backs the workflow automation helper (`/workspace/workflow-automation-helper`, plugin `workspace.helper.recipes`), the "Recipes" side panel that dataset, contour, notepad, quiver and the other shells that list the plugin open via `?ws-helper=%2Fworkspace%2Fworkflow-automation-helper`. module: [recipes.ts](../../server/services/recipes.ts), tests: [recipes.test.ts](../../server/services/recipes.test.ts). app note: [workflow-automation-helper.md](../apps/workflow-automation-helper.md).

the captured shells do not list `recipesApi`, and without it the plugin throws "Could not find endpoint that is expected to always exist: recipesApi". `server/index.ts` injects it next to `codeEnvironmentExecutorApi`. it also injects `settings.recipes = {featureFlags:{}, maxRecipeDuration:"1 year"}`, because the wizard's expiry step reads `getWorkspaceSetting("recipes").maxRecipeDuration` and crashes when the setting is missing. allowed durations are `1 week`, `1 month`, `3 months`, `6 months` and `1 year`. `featureFlags.FLOWS_ENABLED` gates the ticket-creation template and stays off.

## endpoints

client service `WorkflowAutomationService`, plus `WorkflowPreviewService` and searchV2.

| method | path | behaviour |
| --- | --- | --- |
| GET | `/recipeCapabilities` | `{capabilities}`: built-in capabilities plus unit types of persisted workflows |
| GET | `/workflow/allowedOrganizations` | `{enabled:false, allowedOrganizationRids:[<default org>]}` |
| PUT | `/preview/email` | `{content}`, rendered HTML of the email unit |
| POST | `/searchWorkflows` | body `{from,size,query}`. `query` is `terms`, `wildcard`, `and` or `or` over `associatedResources`. returns `{hits, total}`, the `WorkflowView`s the caller can view, newest first |
| PUT | `/workflow/create` | returns a `WorkflowView` |
| GET | `/workflow/me` | views the caller authored or subscribes to |
| POST | `/workflow/view/batch` | body `[rid]` |
| POST | `/workflow/batch/runHistory`, `/workflow/batch/changeHistory` | body `{rids}`, returns `{historiesByRid}` |
| GET / DELETE | `/workflow/{rid}` | |
| PUT | `/workflow/{rid}/edit` | appends a change entry |
| GET | `/workflow/{rid}/mute`, `/unmute` | per user |
| GET | `/worfklow/{rid}/execute` | the typo is the client's path. records a run |
| GET | `/workflow/{rid}/history`, `/runHistory`, `/changeHistory` | |
| PUT | `/workflow/{rid}/pause` (body `{isPaused}`), `/pauseWorkflow`, `/unpauseWorkflow` | |
| PUT | `/workflow/{rid}/makePublic` | |
| GET | `/workflow/{rid}/checkCanMigrateToAutomate` | `{canMigrate:false, reasons:["NOT_SUPPORTED"]}` |
| POST | `/workflow/{rid}/migrateToAutomation` | 400 `Recipes:MigrationToAutomateNotSupported` |

## shapes

- `WorkflowView` is `{workflow:{rid, type:"basic", metadata:{name, description, author, creationTime, creationResource?, expirationTime?, isPaused, isPublic, organization, associatedResources}, schedule, units}, isMuted, isSubscriber, isExpired}`.
- `schedule` (`timeBased` / `eventBased`) and `units` (`email`, `notification`, `datasetPreview`, `datasetRowMapper`, `ticketCreation`) are tagged unions the client builds. they are stored as sent.
- `associatedResources` is computed on save from `creationResource`, any unit `dataset.rid` and email attachment ids. each entry is typed by its rid: DATASET, REPORT, QUIVER_ANALYSIS, NOTEPAD, CONTOUR_DASHBOARD, OBJECT_SET or VERSIONED_OBJECT_SET.
- a run is `{id, timestamp, status}`. the status is `{type:"success", success:{exceptions:[]}}`, or `skipped` when the recipe is paused.
- errors use the conjure shape `{errorCode, errorName, errorInstanceId, parameters}`.

## semantics we picked

- state is a single kv document (namespace `recipes`, key `workflows`).
- a recipe is viewable by its author, admins and subscribers, and by anyone when it is public. a subscriber is a recipient principal id or `__EVERYONE__`. only the author or an admin can edit, pause or delete.
- `isPublic` defaults to `true` when there is no `creationResource`.
- permissions come from the multipass authz batch operations endpoint (`gatekeeperApi`), which already grants `recipes:*`.
- execute records a run, then delivers it. a paused or expired recipe records a `skipped` run with reason `PAUSED` or `EXPIRED` and delivers nothing.
- delivery sends each recipient that has not muted the recipe a `recipes:notification:v1` notification with `arguments.data = {title, bodyText, buttonParameters?}` and `arguments.workflowId`. the notifications app renders it under its Recipes filter, which asks for the `RECIPES_WORKFLOW_NOTIFICATION` type. for an email unit the title is the subject, the body is the paragraphs and the button is the first button block. for a notification unit they are its `title`, `bodyText`, `buttonLink` and `buttonText`. email units also go out through `server/lib/mailer.ts` when SMTP is configured, as plain text.
- recipients are user ids looked up in the accounts table, or every user for `__EVERYONE__`. an id that is not a known user still gets the in-app notification under that id, with no email.
- weekly schedules fire from a 30 second timer. each recipe keeps `lastScheduled`, and a tick fires it once when a `weekBased` day and time in its `zoneDisplayString` time zone falls between `lastScheduled` (or `start`, if later) and now. recipes seen for the first time are not backfilled. `tickRecipes(now)` is exported for tests.
- event schedules of type `datasetUpdate` fire from `onTransactionCommit` in `server/lib/store.ts` whenever a transaction on that dataset commits. a commit through the catalog passes its branch and transaction type, so a recipe with a stored `branch` only fires for that branch, and one with a non-empty `transactionTypes` list only fires for those types. commits from other writers carry neither and fire every matching recipe. `fireDatasetUpdate(rid)` is exported for tests.

- an `email` unit with a `report` attachment (`attachments: [{type: "report", report: {id}}]`) is rendered when the recipe fires: `server/services/recipes.ts` reads the report's current state from `server/services/report.ts` and appends the title, TEXT widget text and TABLE widget rows to the plain text mail, in layout order. other widget types are skipped. `server/test/report-schedule.test.ts` runs a weekly schedule on a fake clock against a local SMTP server and asserts the mail body.
