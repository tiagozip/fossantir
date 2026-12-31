# row level policy evaluation

granular policies stored under `/row-level-policy-service/api/granular-permissions/resources/{rid}/operations/gps:view` are now applied on reads. `server/lib/rlp-eval.ts` compiles the policy into a query `Expr` for the calling user and `execute` in `server/query/executor.ts` wraps every scan of a dataset that has a policy attached.

## policy grammar

the shapes come from the policy editor in the granular-permissions bundle. a policy is `{ condition }` or `{ rules: [{ condition, result: "ALLOW" | "DENY" }] }`. conditions are:

- `true`, `false`
- `and` `{ conditions }`, `or` `{ conditions }`, `not` `{ condition }`
- `comparison` `{ left, operator, right }` with operators `EQUAL`, `GREATER_THAN`, `GREATER_THAN_OR_EQUAL`, `LESS_THAN`, `LESS_THAN_OR_EQUAL`, `INTERSECTS`, `SUBSET_OF`, `SUPERSET_OF`, `REGEX` and `SATISFIES`. operands are `property` (a column), `userProperty` or `constant`.
- `markings` `{ value, filters }`, where `value` is a column or a constant. A column passes when it is null or one of the caller's markings, a constant when the caller holds every marking in it. The older `{ property }` form still works.

columns are written as `{ type: "field", field: { fieldName } }` by the client. user properties are `userId`, `username`, `groupIds`, `authorizedGroupIds`, `markingIds`, `groupNames`, `userAttributes` `{ attributeKey }`, `markings`, `classifications` and `organizationMarkingIds`. constants are `{ type, [type]: { value } }` for string, boolean and string lists.

an operand pair that is known for this caller (user property against constant) is folded to `true` or `false` while compiling. a column against a user value becomes `in`, `eq`, `regex` or an ordered comparison, with values coerced to the column type. anything the compiler does not recognise hides rows, including under `not` and in a DENY rule, and so does a policy with neither `condition` nor `rules`.

## column masking

fossantir extension, since the client has no masking editor: a policy may carry `columnPolicies: { <column>: <condition> }`. a row keeps the column value when the condition holds for the caller and reads `null` otherwise. masking is applied as a projection over the filtered scan, so filters in the surrounding plan see masked values.

## caller

the caller is `currentUser()` plus the groups from `userSnapshot`. attributes, markings and classifications are stored per user in the `row-level-policy-service/user-facts` state map and written with `PUT /granular-permissions/attributes/batch/set` (`{ values: { <userId>: { attributes, markings, classifications } } }`). `PUT .../attributes/batch/get` takes a list of user ids and returns the same map. group custom attributes from multipass are not read.

organization administrators and users holding the marking `fossantir.row-level-policy.bypass` see all rows and all columns.

## where it applies

- `execute` guards the whole plan, including scans inside `inPlan` subqueries and join sides, for every engine.
- `materializedSource` is guarded for local datasets, which covers `foundry-sql-server` queries against local datasets. connection backed datasets read through `foundry-sql-server` are guarded too: `guardedSource` in `server/query/executor.ts` translates the guarded scan into the connection's dialect, inlines the literals and wraps the remote table or query, so the filter and masks run on the remote database. mixed local and remote queries stage the already guarded remote rows.
- `GET` or `POST /restricted-view/views/{rid}/preview` returns `{ columns, rows, rowCount }` for the backing dataset with the view's own `gps:view` policy applied first and the dataset's policy after it. the contour `restrictedView` compute path in `dataset-compute.ts` still reads the backing dataset directly and does not apply the view policy.
- `materializedSource` is guarded for local datasets, which covers `foundry-sql-server` queries against local datasets. connection backed datasets read through `foundry-sql-server` are not guarded.
- `GET` or `POST /restricted-view/views/{rid}/preview` returns `{ columns, rows, rowCount }` for the backing dataset with the view's own `gps:view` policy applied first and the dataset's policy after it. the contour `restrictedView` compute path also applies both policies, including column masks, before the client-requested filters, sort and limit. its persisted results can only be read by the user who created the job.

`phonograph2:read`, which the ontology editor writes on the backing dataset, is enforced on dataset scans together with `gps:view`.

granular policies are persisted in the `row-level-policy-service/granular-policies` state map and survive restarts. the dataset level `policyColumn` and `columnToPolicyMap` configuration is enforced by the same guard.

`server/test/row-level-policy-eval.test.ts` covers two users reading the `customers` dataset through foundry-sql-server and the object set path, masking, admin and bypass access, the attribute routes, the restricted view preview, and a sqlite connection backed dataset read alone and joined to a local one. `server/test/granular-permissions-operations.test.ts` additionally covers every `GranularPermissionsService` operation using the full client paths: attribute round-trip, versioned policy read, per-user decisions before and after facts change, and resource clear.
