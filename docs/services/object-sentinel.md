# object sentinel

`objectSentinelApi` uses `/object-sentinel/api`. the local contracts are `MonitorRegistry`, `MonitorEvents`, and `MonitorValidationService` in bundle `4bb44d5a1c62ac675ed3b52bbdb01c14e6a2019c537895ebf70d25915611106f.js`. no captured responses exist for this service.

implemented routes:

- `POST /registry/v0/monitors` creates a persisted monitor and returns `{locator:{rid,version,branchRid}}`.
- `POST /registry/v0/monitors/{rid}` appends a version.
- `GET /registry/v0/monitors/{rid}/versions` lists versions.
- `GET /registry/v0/monitors/{rid}/versions/{version}` and `/published` return `{monitor,locator}`.
- `POST /registry/v0/monitors/{rid}/versions/{version}/publish` selects the published version.
- `PUT /registry/v0/monitors-search` returns `monitors`, `values`, and `nextPageToken`, and returns them without synthetic executions for object set monitors.
- `POST /validation/v0/validate-create` and `PUT /validation/v0/{rid}/validate-update` return empty `errors`, `warnings`, and `projectScopeIssues`.
- Event history endpoints read the shared persisted execution events. Branch, event id, event type, object rid and pagination filters are supported; latest-per-object selects each object's newest event. Seen markers are per user, and resetting an event-set view replaces its persisted view identifier without deleting history. Time-series job updates upsert event records. The generic `values`, `events`, `summaries` and `latestEventPerObject` response fields and update body are local inferences, not captured contracts. Both `/object-sentinel/api` and the inventory's `/ai-fde/api` paths are supported.
- `GET /registry/v0/monitors-getMonitorStatus/{rid}` returns a running, muted, or disabled status with the latest event and next execution.
- `PUT /registry/v0/getNextExecution` returns upcoming execution timestamps using the monitor's cron schedule (`scheduledEvent` / `schedule` logic) when it has one.
- `GET /registry/v0/getNextExecutionAffectedObjects/{rid}` evaluates the monitor's object set now and lists the objects the next execution would report (`objectRid`, `objectTypeRid`, `changeType`).
- `POST /registry/v0/monitors/published`, `PUT /registry/v0/monitors-getVersions`, `PUT /registry/v0/monitors-getVersions-v2`, and `PUT /registry/v0/monitors-getMonitors` provide bulk lookups. The published lookup returns only the requested rids with published versions, and the latest lookup returns only requested rids (an empty list returns an empty result). Both are backed by the persisted monitor store. `server/test/ops-089-sentinel.test.ts` tests the registry's 25 bulk, branch, version, reference, ownership, mute, disable, rebase and time series operations against stored monitors. The client calls `bulkGetMonitors({monitorRids,branchRid})` and reads `Object.values(response.monitors)`; exact response bodies for these bulk operations were not captured.
- mute, unmute, `POST /registry/v0/disable/{rid}`, `/take-ownership/{rid}`, and `/take-ownership-v2/{rid}` update local monitor metadata.

unknown monitors, versions, and events return Conjure-style 404 errors. author and owner identities come from the shared store. the client explicitly reads `locator` after creation, `monitor` after version retrieval, and `monitors` after search. version-history and event pages include descriptive fields and the generic `values` field because their exact response schemas were not captured.

## execution

object set monitors really evaluate. `server/lib/monitor-runtime.ts` reads the event from the monitor logic (`event`, `scheduledEvent.event`, `automationDependency.event`; `objectSetEvent` with `versionedObjectSetRid` or `notSavedObjectSetEvent` with `objectSetRid`). the event type is `ALL_OBJECTS`, `OBJECT_ADDED`, `OBJECT_REMOVED` or `OBJECT_MODIFIED` (with `eventTypeV2.modified.propertiesModified`, `shouldMonitorObjectsAdded`, `shouldMonitorObjectsRemoved`). the object set rid resolves through `object-set-service` (`temporarySets` / saved sets) or the versioned object sets stored by `hubble`.

- on create and publish the monitor takes a baseline: the set of object rids currently in the object set.
- `server/lib/object-changes.ts` is an edit bus. `objects-writeback.ts` emits an `ObjectEdit` (before and after rows) for every create, modify and delete that an action applies. live monitors re-evaluate the object set on each edit, diff it against the baseline and, when something was added, removed or modified, append a `triggered` event (`triggerType: "live"`) whose `result.triggered.numAffectedObjects` and `affectedObjects` list the objects. a modification counts when the edited object stays in the set and one of the watched properties (any property when the list is empty) changed.
- `scheduledEvent` monitors collect edits and diff at their cron times. `runScheduledMonitors()` runs every 30 seconds and when the monitor's next cron time after its last run has passed it appends a `scheduled` event.
- `POST /executor/v0/monitors/{rid}/execute` runs a monitor now (`ALL_OBJECTS` lists every object in the set). `POST /executor/v0/monitors/batchExecute` takes `{monitorRid, objectSetSource:{objectSetRid}}` and records one `batch` event for all objects in the set, and `batchExecuteStatus`, `batchExecuteSummary`, `batchExecuteStatusByEventId`, `batchExecutionEvents`, `cancelBatchExecution` and `cancelExecution` answer for it.
- disabled monitors never evaluate. events carry the generic `values` page fields like the other event endpoints.

## executor additions

The nine MonitorExecutor operations are exercised in `server/test/monitor-executor.test.ts`. Batch records now persist in PostgreSQL KV. Cancellation accepts the client's `executionId`; summaries accept `eventIds` and return `summaries` with status counts. `executionEffectSummary` aggregates persisted effect results. `validateRun` checks monitor existence and batch size; `validateRunRetry` checks source event existence. `retryEvents` runs the monitor's effects against the selected events' affected objects and records a new retry event. Local batches execute synchronously, so cancellation records cancelled status but cannot undo effects that already completed.

## effects

`server/lib/monitor-effects.ts` runs the effects of every triggered event in the monitor process, by calling the service handlers with an in-process request context and the monitor creator (`metadata.createdBy`) as the user. effects come from `metadata.subscribers[].triggerEffects` and `metadata.scopedTokenEffects.sideEffects.triggerEffects`, keyed by effect id, each a typed union `{type, [type]: body}`.

- `action` (`{actionTypeRid, actionInputs, executionMode}`) posts to `/actions/api/actionsV2`. the first object rid input also becomes `objectRid`, so modify and delete actions edit the affected object.
- `function` (`{functionLocator:{functionRid,functionVersion}, functionInputs}`) runs `executeUntyped` on `function-executor`, using the latest registered version when none is given. a `failed` result fails the effect.
- `logic` (`functionLocator` or `legacyLogicLocator`) runs the AIP Logic function through `_logic-execution.ts`.
- `agent` `createSession{inputs}` opens an `agent-engine` session with the monitor as caller and an idempotency key of event id plus object rid or stream offset. `sendEvents{sessionId, events}` posts each event to that session.
- `notification` has an empty body. its content is `metadata.renderingV2[effectId].triggerEffectsRendering.notificationEffectRendering`: `plainText{shortContent:{heading,message},inputs}` fills `{{key}}` templates from the inputs, `functionRendering` runs the function and uses its `heading`/`message`, and `systemDefault` uses the monitor name and the affected count. recipients are the subscriber (groups expand to members) plus `scopedTokenEffects.sideEffects.recipientsV2[effectId][].staticRecipient`. each gets an `object-sentinel:monitor-triggered-v3` notification with `monitor.rid`, `monitorHistoryId` and `customRendering.shortContent{heading,message,uris}`, which the notifications app renders directly (a uri to the affected object becomes the "Open object" button).

inputs resolve every `EffectInput` variant: `staticValue`, `affectedObject(s)`, `affectedInterface(s)`, `objectReference(List)`, `objectSetRid`, `currentProperty`/`previousProperty` (from the edit's after and before rows), `currentUser`, `relativeTimestamp`, `failureMessage`, `eventId`, `monitorRid`, `streamColumn`, `struct` and `list`. `executionMode.perObject` runs once per affected object (or stream record), the batch and partition modes run once. an effect whose `executionSettings.triggerDependencyDefinition` is `triggerOnFailureThreshold` runs only when its parent failed, with the parent's error as `failureMessage`. otherwise it is skipped.

the event starts `RUNNING`, then records `effects` (per effect status and per execution inputs, outputs and errors), `triggeredEffects`, and `effectsResult` (`allEffectsSucceeded`, `someEffectsFailed{failedEffectIds}` or `someEffectsSkipped{skippedEffectIds}`). `PUT /registry/v0/monitors/{rid}/events/{eventId}/effect-logs` returns one log per execution with `result` `succeeded`, `failed{safeMessage,unsafeMessage}` or `skipped`.

object edits carry an origin chain (`withEditOrigin` in `server/lib/object-changes.ts`). a monitor ignores edits that its own effects caused, so an action effect that keeps an object in the set does not trigger again. set `metadata.cycleDetectionSettings.type` to `cyclesAllowed` to turn this off.

## stream monitors

`streamCondition{datasetRid, branch}` logic listens to `onStreamAppend` in `server/lib/streams.ts`. each batch of records appended to that stream records one `stream` triggered event with `streamRecords` and runs the effects once per record, with `streamColumn` inputs read from the record value.

## persistence

monitor records, versions and events are kept in the kv store. baselines, edits pending for scheduled monitors and the last scheduled run are stored in `object-sentinel/runtime`, so a restart keeps evaluating from the same baseline.

limits: only edits made through actions trigger live monitors. edits to the backing dataset from outside the server are seen at the next cron evaluation only. time series monitor logic gets a plain successful event without evaluation, because no time series point store or quiver job runner exists.

## graphql

`server/lib/automate-graphql.ts` answers the Automate GraphQL queries from the same event store, through `graphql-gateway`:

- `objectSetMonitorLatestEvents(monitorRids, eventFilters{startTime,endTime}, pageToken)` lists one `ObjectSetMonitorHistoryEventForObjects` per triggered event in the window, newest first, with `objectRids` from the affected objects, `failedObjectRids` from the object rids in the inputs of failed effect executions, and `monitorEvent`. pages hold 200 values.
- `objectSetMonitor(rid)` returns `ObjectSetMonitor` with `branch(globalBranchRid)`, `defaultBranchV2` and `defaultBranch`. the branch has `event(id)`, `latestEvents{completeTriggered,inProgressTriggered}` and `combinedEvents(filters, endTime, pageToken)`, 50 per page, newest first, each wrapped as `ObjectSetMonitorCombinedHistoryEvent_ProjectScoped`. the filters map `create` and `publish` events to `CONDITION_EDITED`, `manual` and `batch` to `MANUAL_EXECUTION`, the rest to `TRIGGERED`, a failed effect to `EFFECT_FAILED`, a failed event without effects to `EVALUATION_FAILED` and `recovered` to `RECOVERED`.
- `resourceMetadata(rid)` for a monitor rid returns a `ResourceMetadata` whose `resource` is that `ObjectSetMonitor`, which is what `AutomationNotificationEventQuery` reads.
- events are `ObjectSetMonitorHistoryEvent_MonitorTriggered`, `_MonitorLogicUpdated` for create and publish, or `_MonitorRecovered`. `triggeredEffectsV2` has one entry per effect run with `effectType` (`ACTION`, `FUNCTION`, `FOUNDRY_LOGIC`, `NOTIFICATION`, `AGENT`), `anyEffectFailed`, and one batch whose `effectLogs` carry `triggeredByObjectRids` and a `Success`, `Failure{failureLog}` or `Skipped` result.
- the object monitoring client's persisted queries in `server/data/object-sentinel-queries.json` are now looked up by hash before the dataset app's queries, because both apps ship a `CompassResourceQuery` with different bodies.

`server/test/automate-graphql.test.ts` covers the three query shapes. in a browser, `/workspace/object-monitoring/automation/<rid>/main/view/history` loads the combined events and opens the newest event, but the single automation view then fails in its header with React error 306, because a lazy component in the missing chunks `ba6c487a…`, `f88a073f…` and `b2743e4a…` (listed in `docs/reference/unfetchable-chunks.json`) never loads. the overview tab fails the same way.
