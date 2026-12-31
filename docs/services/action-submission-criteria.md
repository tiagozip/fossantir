# action submission criteria

this note covers the validation path for custom action types in `server/services/actions.ts`. the engine runs for action types that `modifyOntology` stored in `server/lib/ontology-changes.ts`. dataset-backed create, modify and delete types still go through `objects-writeback.ts`, which this service calls unchanged.

## covered routes

- POST `/actions/api/actions/validate` and `/actions/api/actions/validatePreview` evaluate parameters and submission criteria for a custom action type. the preview uses the unsaved definition in `actionType` when the client sends one, and both table-edit routes enforce the same criteria. dataset-backed types fall through to `objects-writeback.ts`.
- POST `/actions/api/actions/bulk-validate` answers each entry. when no entry names a custom type, the whole request falls through to `objects-writeback.ts` unchanged.
- POST `/actions/api/actions`, `/actionsV2` and `/actions/async` refuse a custom action type whose parameters or criteria fail, with HTTP 400 and `Default:InvalidArgument`. valid requests continue to the existing apply path.

## where the definition lives

`modifyOntology({actionTypesToCreate})` stores these fields on the action type:

- `actionTypeLogic.validation.parameterValidations[id].defaultValidation.validation` holds `required` and `allowedValues` for each parameter.
- `actionTypeLogic.validation.actionTypeLevelValidation` (or `actionTypeLevelValidationV2`) holds `rules`, a record keyed by criterion id, and `ordering`.
- each rule is `{condition, failureMessage}`. all rules must pass, and each failing rule is reported with its own message.

parameters are read by rid or by id. values are coerced by the parameter type first, then checked against `allowedValues`, then the criteria run against the coerced values.

## shapes

the `and`, `or`, `not` and `alwaysTrue` condition tags match the client bundle `bundles/frontend/61cbf2c62490a76d24c704e355ccbd4e09f1408c320b94c862fd5b7026f2a00f.js`. the bundle writes them as `{type: "and", and: {subConditions}}`, `{type: "or", or: {subConditions}}` and `{type: "not", not: {originalCondition}}`.

the leaf tags and their bodies are inferred and have not been checked against a client save:

- `parameterValue`: `{parameterId, operator}`
- `objectProperty`: `{parameterId, propertyName, operator}`, reading the property from the object the parameter points at
- `groupMembership`: `{groupId}`, checked against the current user's multipass groups and the everyone group
- `currentUserId`: `{userId}`

operators are tagged the same way, as `{type, [type]: {values, isNot?}}`. supported tags are `is`, `contains`, `startsWith`, `endsWith`, `lessThan`, `greaterThan`, `isEmpty`, `isTrue` and `isFalse`. an unknown condition tag evaluates to false.

allowed values supported: `oneOf` (`values`), `range` (`min`, `max`), `stringLength` (`min`, `max`), `regex` (`pattern`, `flags`), `dateRange` (`min`, `max` as ISO dates) and `objectSetSize` (`min`, `max`). parameter types checked and coerced: integer and long, double, boolean, date, timestamp. other types pass through.

## response

the validate response keeps the shape the dataset-backed path already returns, with two additions.

- `parameterResults` is keyed by parameter rid. a failing parameter carries `failedResult.message`.
- `results` is keyed by criterion id, as `{type: "valid"}` or `{type: "invalid", invalid: {failureMessage}}`.
- `failedSubmissionCriteria` lists `{ruleId, failureMessage}` for each failing criterion. the client's handling of this field was not found in the bundle, so its exact expected shape is unverified.

## limits

the current user comes from `currentUser()`, so the server reads it from the request context. group membership is read once per request through `getUser`. object property comparisons resolve the object by primary key from the dataset rows, and an unresolved object compares as undefined.

`server/test/action-submission-criteria.test.ts` covers a group-gated criterion and an AND/OR tree that resolve differently for two users, parameter failures and coercion, bulk validation, the preview route, and the apply refusal.
