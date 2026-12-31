# edits api

implemented in `server/services/edits.ts`.

in the client bundles (`bundles/frontend/5b32d177...js`, `87cebea3...js`, `00fc584c...js` and `840cee30...js`), `EditsHistoryService`, `BranchSafeEditsHistoryService` and `ExperimentalActionsEditsService` are constructed with `fetchClient(..., "actionsApi")`, so their calls hit `/actions/api/edits-history/actions/*` and `/actions/api/edits/*`. `server/services/edits.ts` exports handlers for both `/actions/api` (`actionsEditsHistoryService` and `actionsExperimentalEditsService`) and `/edits/api` (`editsApi`).

## endpoints

### POST /actions/api/edits-history/actions/getObjectEdits
### POST /actions/api/edits-history/actions/getObjectEditsWithFilters
### POST /edits/api/edits-history/actions/getObjectEdits
### POST /edits/api/edits-history/actions/getObjectEditsWithFilters

request body, as the client sends it (`bundles/frontend/2168d509...js`, `getObjectEdits({object, pageSize, pageToken, sortOrder}, owningRid, branchRid, scenarioRid)`):

- `object`: `{ objectTypeRid, primaryKey }`. the client keys `primaryKey` by property type rid with typed values or plain scalars. the handler unwraps typed values before comparing keys.
- `filter`: optional filter tree (`andFilter`, `orFilter`, `notFilter`, `noFilter`, `timestampFilter`, `actionRids`, `actionTypeRids`, `userIds`).
- `pageSize`: optional, default 25, capped at 100.
- `pageToken`: optional, an offset encoded as a string.
- `sortOrder`: `NEWEST_FIRST` (default), `OLDEST_FIRST`, `{ type: "newestFirst" }` or `{ type: "oldestFirst" }`.

query parameters `owningRid`, `branchRid` and `scenarioRid` scope the returned entries. when `branchRid` is given, only rows recorded on that branch match, with unbranched rows defaulting to `master`. when `scenarioRid` is omitted, scenario-scoped rows are excluded; when `scenarioRid` is given, only rows from that scenario match.

response:

```json
{ "edits": [ { "edit": { "type": "modify", ... }, "attribution": { "timestamp": "...", "user": "..." }, "editsVersion": "..." } ], "nextPageToken": null }
```

each `edit` carries its values in `create.edits`, `modify.edits` with `modify.previousValues`, or `delete.previousValues`, shaped `{ datasources: { [datasetRid]: { properties: { [propertyRid]: typedValue } } } }`. a modify lists only the changed properties.

a request without `object.objectTypeRid` or `object.primaryKey` gets a 400 with a Conjure error body (`errorCode`, `errorName`, `errorInstanceId`, `parameters`).

### POST /actions/api/edits-history/actions/getObjectTypeEdits
### POST /edits/api/edits-history/actions/getObjectTypeEdits

accepts `{ objectTypeRid, filter?, sortOrder?, pageSize?, pageToken? }` and query parameters `owningRid`, `branchRid` and `scenarioRid` (`bundles/frontend/87cebea3...js`). returns `{ edits: [{ primaryKey, objectEdit }], nextPageToken }`, with `primaryKey` keyed by property rid with typed values. returns 400 when `objectTypeRid` is missing.

### POST /actions/api/edits-history/actions/getBulkObjectEdits
### POST /edits/api/edits-history/actions/getBulkObjectEdits

accepts `{ objectLocators: [{ objectTypeRid, primaryKey }], filter?, sortOrder?, pageSize?, pageToken? }` and query parameters `owningRid`, `branchRid` and `scenarioRid` (`bundles/frontend/00fc584c...js`). returns `{ edits: [{ objectLocator, objectEdit }], nextPageToken }`. returns 400 when `objectLocators` is not an array.

### POST /actions/api/edits-history/actions/getEditsHistoryStatus
### POST /edits/api/edits-history/actions/getEditsHistoryStatus

accepts `{ objectTypeRid?, objectTypeRids? }` and query parameter `branchRid`. returns `"INITIALIZED"` status for the requested object types (`EditsHistoryStatus` in `bundles/frontend/1e9366f6...js`).

### POST /actions/api/edits-history/actions/deleteEditsHistoryObjectTypes
### POST /edits/api/edits-history/actions/deleteEditsHistoryObjectTypes

accepts `{ objectTypeRid?, objectTypeRids?, objectTypeId?, objectTypeIds? }` and query parameter `ontologyRid`. removes matching entries from `editLog` and returns `{ deletedObjectTypeRids, deletedCount }`.

### DELETE /actions/api/edits
### DELETE /edits/api/edits

`ExperimentalActionsEditsService.deleteEdits` (`bundles/frontend/0f822634...js`). deletes entries from `editLog` matching the supplied `objectTypeRids`, `objectTypeIds` or `locators` and returns `{ deletedCount }`.

### POST /actions/api/edits/compact
### POST /edits/api/edits/compact

`ExperimentalActionsEditsService.compactEdits` (`ICompactionTarget` in `bundles/frontend/0f822634...js`: `{ type: "locators", locators }` or `{ type: "objectTypeId", objectTypeId }`). keeps the latest edit entry per object for the target and removes older entries from `editLog`, returning `{ compactedCount }`.

### POST /actions/api/edits/deleteEditsHistoryEntries
### POST /edits/api/edits/deleteEditsHistoryEntries

`ExperimentalActionsEditsService.deleteEditsHistoryEntries` (`EditsHistoryEntryModificationType` in `bundles/frontend/0f822634...js`: `ADD`, `DELETE`, `MODIFY`). deletes matching history entries by `entries`, `editsVersions`, `modificationTypes`, `objectTypeRid` or `object`, returning `{ deletedCount }`.

## data

`editLog` is an exported array in `server/services/edits.ts`. every entry is `{ object, entry, branchRid?, scenarioRid?, owningRid?, ontologyRid? }`. `server/services/objects-writeback.ts` appends to `editLog` when an action creates, modifies or deletes an object.

History lookups filter the shared action edit log; status includes an edit count per requested type and scope. The log is currently process-local and is not reconstructed on restart.
