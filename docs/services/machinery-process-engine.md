# machinery process engine

a process instance binds one object to a machinery process. the object's state property holds the current state, and the process definition decides how that property moves.

## definition shape

processes use the v2 graph from `/v2/process/create`. the engine reads these parts of `definition.v2`:

- `nodes` with `type: "stateValue"` and `data.value` as the state name.
- `edges` with `type: "stateToState"`, `source` and `target` pointing at state nodes, and optional `data`.

edge `data` supports these keys:

- `guard`: `{ property, operator, value? }`. operators are `equals`, `notEquals`, `isEmpty` and `isNotEmpty`.
- `set`: extra property values written to the object together with the state change.
- `manualOnly`: when true, only the manual transition route can take the edge.
- `timer`: `{ cron, timeZone? }`. the edge fires on that schedule using `server/lib/cron.ts`. the time zone defaults to UTC.

edges with neither `manualOnly` nor `timer` run automatically when the bound object changes.

## routes

all routes sit under `/machinery/api`.

- `POST /v2/process/{rid}/instances/create` with `{ typeId, primaryKey, stateProperty }`. the object must exist, and its current property value must be a state in the process.
- `GET /v2/process/{rid}/instances/{instanceRid}/state` returns the instance, its pending timers and its allowed transitions from the current state.
- `GET /v2/process/{rid}/instances/{instanceRid}/history` returns `{ history }`, one row per applied or failed transition.
- `POST /v2/process/{rid}/instances/{instanceRid}/transition` with `{ to }` or `{ transitionId }`. it returns 409 when no edge leaves the current state for that target, or when the guard fails.

## how it runs

the engine subscribes to `onObjectEdit`. an edit to the bound object first syncs the state when someone changed the property by hand, then runs automatic transitions in a loop of at most 16 steps. writes go through `entryEdit` from `objects-writeback` inside `withEditOrigin`, so the engine skips its own edits.

a tick every second calls `runDueTimers`, which fires due timer edges and reschedules the rest.

history rows carry `from`, `to`, `transitionId`, `status`, `trigger`, the written values and any problems. the trigger type is one of `created`, `objectEdit`, `timer`, `manual` or `external`. rejected manual requests return 409 and leave no history row.

## gaps

- the client bundle has no captured contract for instances, so the instance routes are fossantir's own.
- an instance evaluates against the latest master version of its process.
- object deletes do not affect instances.
- instances and history persist through `kvSet` as whole documents.

## autopilot edits history analysis

`POST /machinery/api/autopilot-edits-history-analysis/get-analyzed-edits-history-for-object` and `.../get-transitions` are computed in `server/lib/autopilot-history.ts` from the postgres object store edit journal (`objectStoreEdits`, rows with before and after snapshots). each edit's snapshots are tested against the request's temporary object sets by compiling the set into a plan and running it on duckdb over a one-row relation, giving `previousObjectStates` and `nextObjectStates` (the object set rids the object belonged to before and after). `get-transitions` evaluates `from`, `to` and `fullTransition` filters the same way and returns the matching primary keys, action types and owning rids per filter key, with `actionRids` and `actionTypeRids` edit filters, `owningRid`, paging and `newestFirst` or `oldestFirst` sorting. only master branch edits are journaled, and sets that traverse links cannot be evaluated against a snapshot, so they never match. covered by `server/test/autopilot-history-operations.test.ts`.
