# action side effects and action log

this note covers what happens around an applied action: the writeback webhooks, the notifications, the action log and the per-user criteria check. the code is in `server/lib/action-effects.ts`, `server/services/objects-writeback.ts` and `server/services/actions.ts`.

## where the configuration lives

`modifyOntology({actionTypesToCreate})` now keeps `webhooks` and `revert` from the request on `actionTypeLogic`, next to the `notifications` list it already kept. the client reads the same three fields when it decides whether an action can run offline (`logic`, `webhooks`, `notifications`, `effects` in the action form bundle `1e9366f6...js`), so the top level names match the client. the inner shapes below are ours where the bundle does not show them.

- `webhooks.synchronousPreWritebackWebhook` is `{webhookRid, inputMappings?}`. it runs before the write. if it fails, the apply answers HTTP 400 with `Actions:SynchronousWebhookFailed` and nothing is written.
- `webhooks.asynchronousPostWritebackWebhooks` is a list of the same shape. each runs after the write. a failure is recorded on the action and does not undo it.
- `inputMappings` maps a webhook input name to `{type: "parameter", parameter: {parameterId}}`, `{type: "static", static: {value}}`, `{type: "actionRid"}` or `{type: "userId"}`. without mappings, every input the webhook declares (see `docs/services/webhooks-runtime.md`) is filled from the parameter with the same id, or from `actionRid`, `actionTypeRid` and `userId`.
- `notifications` is a list of `{body, toRecipients}`. a `templateNotification` body reads `shortBody.basic.heading`, `shortBody.basic.content` and the first `shortBody.basic.links` entry, and falls back to `emailBody.basic.subject` and `body`. `{{parameterId}}` placeholders are replaced with the parameter values. recipients are `{type: "static", static: {userIds}}`, `{type: "parameter", parameter: {parameterId}}` (a user id or a list of them), or the current user when the field is missing. `functionGenerated` bodies are recorded as `unsupported`.

notifications are stored with type `actions:action-triggered` and arguments `shortHeading`, `shortContent`, `shortLinkUrl` and `shortLinkMessage`. those four argument names are the ones the notifications panel renders for that type.

the pre webhook runs for `POST /actions/api/actions`, `/actionsV2` and `/actions/async`, which covers the ui form and the public api `apply`. post webhooks and notifications run for every applied action, including each row of a table edit batch.

## action records

`action_records` gained `applied_by` and `side_effects` (migration `102_action_record_effects.sql`). each side effect is `{kind: "webhook", phase, webhookRid, status, executionId?, error?}` or `{kind: "notification", recipient, status, heading?}`. `settleActionWrites()` from `objects-writeback.ts` waits for the post effects and their persistence, which the tests use.

## action log

`POST /actions/api/actions/log/object/batch` follows the action log widget in `f612a9ef...js`. it reads `filter.objectLocatorFilter` and `filter.actionTypeFilter`, `batchSize` and `pagingToken`.

- an action matches when it edited the object, or, for `objectEditedOrUsedAsParameter`, when one of its parameters points at the object as a locator or an object rid. tagged primary key values such as `{type: "string", string: "JFK"}` are unwrapped.
- `actionTypeFilter` narrows to the action type rids it contains. `noFilter` keeps everything.
- the page token is an offset, and `nextPageToken` is null on the last page.
- each value carries `action.actionAttribution.createdBy` from the user who applied it, `action.reverted` and the recorded `sideEffects`.

## per-user criteria

`POST /actions/api/actions/validate-actions-user-criteria-for-user` evaluates, for each custom action type, the submission criteria whose condition only uses `currentUserId`, `groupMembership`, `alwaysTrue` or combinations of them. it answers `{results: {rid: {type: "valid", valid: {}}}}` or `{type: "invalid", invalid: {failedCriteria: [{ruleId, failureMessage}]}}`. the invalid shape is ours, the client consumer of this route was not found.

## public api

`/api/v2/ontologies/{ont}/actions/{action}/validate` and `apply` now fill `submissionCriteria` with `{result, configuredFailureMessage?}` for custom action types, and a failed criterion makes the result `INVALID`.

## tests

`server/test/action-effects.test.ts` applies a custom action with a pre and a post webhook and a notification against a local receiver, checks the webhook bodies, the stored notification, the log entry and its attribution, reverts the action, checks that a failing pre webhook blocks the write, and checks the per-user and public api criteria for a member and a non-member of the gating group.

## function-backed actions

an action type whose logic holds a `functionRule` or `batchedFunctionRule` runs that function through `function-executor` when it is applied. `functionInputValues` maps each function input name to `{type: "parameterId", parameterId}` (the action parameter value is passed) or to a literal value. we own the edit return shape: the function returns a list, or `{edits: [...]}`, of `{type: "create" | "modify" | "delete", objectTypeId, primaryKey, properties}`. every edit is checked before any write, so a bad edit or a thrown error answers `400` with `Actions:FunctionExecutionRuntimeError` or `Default:InvalidArgument` and writes nothing. the applied edits go into one action record, so the action log, the post writeback webhooks, the notifications and `/actions/revert` work for them the same way they do for rule-based actions. validation answers `VALID` for function rules without running the function. `server/test/action-function-rule.test.ts` covers this.
