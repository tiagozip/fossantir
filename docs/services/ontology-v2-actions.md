# ontology v2 actions

public ontology api action execution, served from `server/services/ontology-v2-actions.ts` under `/api/v2/ontologies`. the shapes follow the sdk api-docs yaml in the frontend bundles.

## endpoints

- `POST /api/v2/ontologies/{ont}/actions/{action}/apply`
- `POST /api/v2/ontologies/{ont}/actions/{action}/applyBatch`
- `POST /api/v2/ontologies/{ont}/actions/{action}/validate`

`{ont}` is not checked, every ontology name resolves to the one ontology. `{action}` is a metadata `apiName` such as `create-airports` or an action type rid.

## requests

`apply` takes `{parameters, options: {mode, returnEdits}}`. `mode` is `VALIDATE_ONLY` or `VALIDATE_AND_EXECUTE` (default). `returnEdits` is `ALL`, `ALL_V2_WITH_DELETIONS` (what `@osdk/client` sends for `$returnEdits: true`, answered like `ALL`) or `NONE` (default). `applyBatch` takes `{requests: [{parameters}], options: {returnEdits}}` with at most 20 requests.

parameters are keyed by parameter id, not by rid. an object reference parameter such as `objectRid` takes the primary key value. a full object rid also works.

## responses

- `apply` returns `{validation}` and adds `edits` when `returnEdits` is `ALL` and the action ran.
- `validate` returns the validation object directly: `{result, submissionCriteria: [], parameters: {id: {result, evaluatedConstraints: [], required}}}`.
- `applyBatch` returns `{edits}` for `ALL` and `{}` for `NONE`.
- `edits` is `{type: "edits", edits: [{type: addObject|modifyObject|deleteObject, primaryKey, objectType}], addedObjectCount, modifiedObjectsCount, deletedObjectsCount, addedLinksCount, deletedLinksCount, editedObjectTypes}`. the primary key is a number when the property type is numeric.

link edits are never produced, the counts for links are always 0.

## errors

- `ActionNotFound`, 404 NOT_FOUND, unknown action.
- `ParameterObjectNotFound`, 404 NOT_FOUND, an object reference points at no object. parameters carry `objectType` and `parameterId`.
- `ActionValidationFailed`, 400 INVALID_ARGUMENT, everything else, including unknown parameters. parameters carry `actionType` and `problems`.
- `BatchRequestSizeExceededLimit`, 400, more than 20 requests.

`validate` and `VALIDATE_ONLY` never fail on invalid input, they return `result: INVALID` with the per parameter results.

## execution

validation runs a dry run through `entryEdit` from `objects-writeback.ts`. execution posts to the writeback `/actions` route, so every applied action gets an action record, an edit log entry and an object change event like the ones the ui produces. `applyBatch` validates every request first, then runs them through `/actions/apply/table-edit`, which restores the dataset files if a write fails.

built in `create-`, `modify-` and `delete-` actions and custom actions with an add, modify or delete object rule are supported. custom actions with several rules or other rule types are not resolved and answer `ActionNotFound`.

## not done

- submission criteria come from the custom action type criteria (see `docs/services/action-side-effects.md`). built in create, modify and delete actions have none.
- link edit rules.
- batch requests are not checked against each other, two creates with the same key in one batch fail at write time.
- attachments, media and struct parameter values are passed through unchanged.

## gaia object creation

`web/gotham/gaia-object-actions.ts` discovers creatable geopoint and geoshape types from `GET /api/v2/ontologies/{ont}/fullMetadata?gaiaDiscovery=true`. that narrow mode keeps only actions the caller can read and write on both the action type and its object type, and skips virtual datasets. the plain metadata routes stay unfiltered.

`CreatableGeopoint` and `CreatableGeoshape` are built-in interfaces. only the seeded `map_points` and `map_shapes` types opt in, mapping their `geometry` property, so other geo datasets are not offered. action definitions carry `propertyParameters` (property to parameter id) and `objectParameter` (the modify target).

geometry parameters are stored as WGS84 GeoJSON in `GEOPOINT`, `GEOHASH` and `GEOSHAPE` columns and read back through the v2 object routes. bad geometries are `ActionValidationFailed`, and required parameters are enforced on `validate` and `apply`. apply needs write access on the action type resource as well as the object type.

the adapter reads the created or modified object back after `apply` and throws `GaiaReadbackError` with `committed = true` if that fails, so callers do not repeat the write.
